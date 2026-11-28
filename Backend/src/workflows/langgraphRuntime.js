/**
 * Stage 7 — Official @langchain/langgraph Re-exports & Durable Checkpoint Saver
 *
 * Uses the real `@langchain/langgraph` package (`StateGraph`, `Annotation`, `START`, `END`,
 * `MemorySaver`, `BaseCheckpointSaver`) and extends `MemorySaver` to persist checkpoints:
 *   - Development (`NODE_ENV !== 'production'`): Local JSON fallback (`Backend/data/workflow_checkpoints.json`)
 *     when `MONGODB_URI` is not configured.
 *   - Production (`NODE_ENV === 'production'`): Requires MongoDB (`MONGODB_URI`) and stores checkpoints
 *     durably in the `workflow_checkpoints` collection.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  StateGraph,
  Annotation,
  START,
  END,
  MemorySaver,
  BaseCheckpointSaver
} from '@langchain/langgraph';
import { getStorageStatus, LeadStoreError } from '../services/leadStoreService.js';

export { StateGraph, Annotation, START, END, MemorySaver, BaseCheckpointSaver };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_CHECKPOINT_FILE = path.resolve(
  __dirname,
  '../../data/workflow_checkpoints.json'
);

/**
 * Recursively converts Uint8Array instances inside MemorySaver's `storage` and `writes`
 * structures to JSON-safe `{ __uint8_base64__: "..." }` objects and back.
 */
function serializeBinaryTree(value) {
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    return { __uint8_base64__: Buffer.from(value).toString('base64') };
  }
  if (Array.isArray(value)) {
    return value.map((item) => serializeBinaryTree(item));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = serializeBinaryTree(v);
    }
    return out;
  }
  return value;
}

function deserializeBinaryTree(value) {
  if (value && typeof value === 'object' && typeof value.__uint8_base64__ === 'string') {
    return new Uint8Array(Buffer.from(value.__uint8_base64__, 'base64'));
  }
  if (Array.isArray(value)) {
    return value.map((item) => deserializeBinaryTree(item));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = deserializeBinaryTree(v);
    }
    return out;
  }
  return value;
}

const inMemoryFileMirror = new Map();
const fileWriteQueue = new Map();

let cachedMongoCheckpointClient = null;
let cachedMongoCheckpointCollection = null;
let cachedMongoCheckpointUri = null;

async function getMongoCheckpointCollection(env = process.env) {
  const status = getStorageStatus(env);
  if (status.isProduction && !status.mongoConfigured) {
    throw new LeadStoreError(
      'PRODUCTION_MONGODB_REQUIRED',
      'MongoDB (MONGODB_URI) is required in production (NODE_ENV=production) for durable workflow checkpoints.',
      503
    );
  }

  if (!status.mongoConfigured) {
    return null;
  }

  const uri = env.MONGODB_URI.trim();
  if (cachedMongoCheckpointCollection && cachedMongoCheckpointUri === uri) {
    return cachedMongoCheckpointCollection;
  }

  try {
    const mongodbModule = await import('mongodb');
    const MongoClient = mongodbModule.MongoClient || mongodbModule.default?.MongoClient;
    if (!MongoClient) {
      throw new Error('MongoDB driver MongoClient export is unavailable.');
    }

    cachedMongoCheckpointClient = new MongoClient(uri, { serverSelectionTimeoutMS: 4000 });
    await cachedMongoCheckpointClient.connect();
    const dbName = env.MONGODB_DB_NAME || 'nexus_ai';
    cachedMongoCheckpointCollection = cachedMongoCheckpointClient
      .db(dbName)
      .collection('workflow_checkpoints');
    cachedMongoCheckpointUri = uri;
    return cachedMongoCheckpointCollection;
  } catch (err) {
    if (status.isProduction) {
      throw new LeadStoreError(
        'PRODUCTION_MONGODB_CONNECTION_ERROR',
        `Failed to connect to MongoDB for production workflow checkpoints: ${err.message}`,
        503
      );
    }
    return null;
  }
}

/**
 * Official `@langchain/langgraph` checkpointer extending `MemorySaver` (`BaseCheckpointSaver`)
 * with durable persistence to MongoDB (required in production) or Local JSON Fallback (development).
 */
export class LocalJsonCheckpointer extends MemorySaver {
  constructor(filePath = DEFAULT_CHECKPOINT_FILE, options = {}) {
    super();
    this.filePath = filePath || DEFAULT_CHECKPOINT_FILE;
    this.env = options.env || process.env;
    const status = getStorageStatus(this.env);
    this.backendType = status.mongoConfigured
      ? 'mongodb_langgraph_checkpointer'
      : 'local_json_langgraph_checkpointer';

    if (!inMemoryFileMirror.has(this.filePath)) {
      inMemoryFileMirror.set(this.filePath, { storage: {}, writes: {} });
    }
  }

  _getFileMirror() {
    return inMemoryFileMirror.get(this.filePath);
  }

  async _loadThreadIntoMemory(threadId) {
    if (!threadId) return;
    const status = getStorageStatus(this.env);
    if (status.isProduction && !status.mongoConfigured) {
      throw new LeadStoreError(
        'PRODUCTION_MONGODB_REQUIRED',
        'MongoDB (MONGODB_URI) is required in production (NODE_ENV=production) for durable workflow checkpoints.',
        503
      );
    }

    const mongoCol = await getMongoCheckpointCollection(this.env);
    if (mongoCol) {
      this.backendType = 'mongodb_langgraph_checkpointer';
      const doc = await mongoCol.findOne({ threadId });
      if (doc) {
        if (doc.threadStorage) {
          this.storage[threadId] = deserializeBinaryTree(doc.threadStorage);
        }
        if (doc.threadWrites && typeof doc.threadWrites === 'object') {
          for (const [k, v] of Object.entries(doc.threadWrites)) {
            this.writes[k] = deserializeBinaryTree(v);
          }
        }
      }
      return;
    }

    // Local JSON fallback for development/testing
    const mirror = this._getFileMirror();
    let diskData = null;
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      if (raw.trim()) {
        diskData = JSON.parse(raw);
      }
    } catch (err) {
      if (err.code !== 'ENOENT' && !(err instanceof SyntaxError)) {
        throw err;
      }
    }

    const mergedStorage = {
      ...(diskData?.storage || {}),
      ...(mirror.storage || {})
    };
    const mergedWrites = {
      ...(diskData?.writes || {}),
      ...(mirror.writes || {})
    };

    if (mergedStorage[threadId]) {
      this.storage[threadId] = deserializeBinaryTree(mergedStorage[threadId]);
    }
    for (const [wKey, wVal] of Object.entries(mergedWrites)) {
      if (wKey.startsWith(`${threadId}:`) || wKey.includes(threadId)) {
        this.writes[wKey] = deserializeBinaryTree(wVal);
      }
    }
  }

  async _persistThreadFromMemory(threadId) {
    if (!threadId) return;
    const status = getStorageStatus(this.env);
    if (status.isProduction && !status.mongoConfigured) {
      throw new LeadStoreError(
        'PRODUCTION_MONGODB_REQUIRED',
        'MongoDB (MONGODB_URI) is required in production (NODE_ENV=production) for durable workflow checkpoints.',
        503
      );
    }

    const serializedThreadStorage = serializeBinaryTree(this.storage[threadId] || {});
    const serializedThreadWrites = {};
    for (const [wKey, wVal] of Object.entries(this.writes)) {
      if (wKey.startsWith(`${threadId}:`) || wKey.includes(threadId)) {
        serializedThreadWrites[wKey] = serializeBinaryTree(wVal);
      }
    }

    const mongoCol = await getMongoCheckpointCollection(this.env);
    if (mongoCol) {
      this.backendType = 'mongodb_langgraph_checkpointer';
      await mongoCol.updateOne(
        { threadId },
        {
          $set: {
            threadId,
            threadStorage: serializedThreadStorage,
            threadWrites: serializedThreadWrites,
            updatedAt: new Date().toISOString()
          }
        },
        { upsert: true }
      );
      return;
    }

    const mirror = this._getFileMirror();
    mirror.storage[threadId] = serializedThreadStorage;
    for (const [wKey, wVal] of Object.entries(serializedThreadWrites)) {
      mirror.writes[wKey] = wVal;
    }

    const prevLock = fileWriteQueue.get(this.filePath) || Promise.resolve();
    const nextLock = prevLock
      .catch(() => {})
      .then(async () => {
        let existingDisk = { storage: {}, writes: {} };
        try {
          const raw = await fs.readFile(this.filePath, 'utf8');
          if (raw.trim()) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
              existingDisk = parsed;
            }
          }
        } catch {
          // Ignore ENOENT or transient parse error
        }

        const payloadToSave = {
          storage: { ...(existingDisk.storage || {}), ...mirror.storage },
          writes: { ...(existingDisk.writes || {}), ...mirror.writes }
        };

        await fs.mkdir(path.dirname(this.filePath), { recursive: true });
        const tmpFile = `${this.filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
        await fs.writeFile(tmpFile, JSON.stringify(payloadToSave, null, 2), 'utf8');
        try {
          await fs.rename(tmpFile, this.filePath);
        } catch {
          await fs
            .writeFile(this.filePath, JSON.stringify(payloadToSave, null, 2), 'utf8')
            .catch(() => {});
          await fs.unlink(tmpFile).catch(() => {});
        }
      });

    fileWriteQueue.set(this.filePath, nextLock);
    await nextLock;
  }

  async getTuple(config) {
    const threadId = config?.configurable?.thread_id;
    await this._loadThreadIntoMemory(threadId);
    return await super.getTuple(config);
  }

  async put(config, checkpoint, metadata, newVersions) {
    const threadId = config?.configurable?.thread_id;
    await this._loadThreadIntoMemory(threadId);
    const savedConfig = await super.put(config, checkpoint, metadata, newVersions);
    await this._persistThreadFromMemory(threadId);
    return savedConfig;
  }

  async putWrites(config, writes, taskId) {
    const threadId = config?.configurable?.thread_id;
    await this._loadThreadIntoMemory(threadId);
    await super.putWrites(config, writes, taskId);
    await this._persistThreadFromMemory(threadId);
  }
}
