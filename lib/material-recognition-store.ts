import type { RecognitionRecord, RecognitionRecords } from "./material-recognition";

type Stored = { owner: string; jobId: string; blockId: string; record: RecognitionRecord };
const storeName = "results";
let ready: Promise<IDBDatabase> | undefined;

function database() {
  if (!ready) {
    ready = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("feynman-material-recognition", 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: ["owner", "jobId", "blockId"] })
        .createIndex("job", ["owner", "jobId"]);
      request.onsuccess = () => {
        const connection = request.result;
        connection.onversionchange = () => { connection.close(); ready = undefined; };
        resolve(connection);
      };
      request.onerror = request.onblocked = () => reject(new Error("无法打开识别结果存储。"));
    });
    ready.catch(() => { ready = undefined; });
  }
  return ready;
}

async function operation<T>(mode: IDBTransactionMode, task: (store: IDBObjectStore) => IDBRequest<T>) {
  const connection = await database();
  return new Promise<T>((resolve, reject) => {
    const transaction = connection.transaction(storeName, mode);
    const request = task(transaction.objectStore(storeName));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = transaction.onabort = () => reject(new Error("识别结果暂时无法保存。"));
  });
}

export async function readRecognitionRecords(owner: string, jobId: string): Promise<RecognitionRecords> {
  const rows: Stored[] = await operation("readonly", store => store.index("job").getAll([owner, jobId]));
  return Object.fromEntries(rows.map(({ blockId, record }) => [blockId, record]));
}

export async function saveRecognitionRecord(owner: string, jobId: string, blockId: string, record: RecognitionRecord) {
  const item: Stored = { owner, jobId, blockId, record };
  await operation("readwrite", store => store.put(item));
}
