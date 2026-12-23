import type { Layer } from "./model";
const imported = "dtp-sources-v1";
const cleaned = "dtp-clean-v2";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("cit-training", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("layers");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
}

export async function local(write?: Layer[]): Promise<Layer[]> {
  const db = await openDatabase();
  try {
    const version = await new Promise<number>((resolve, reject) => {
      const store = db.transaction("layers").objectStore("layers");
      const v1 = store.get(imported);
      const v2 = store.get(cleaned);
      v2.onsuccess = () => resolve(v2.result ? 2 : v1.result ? 1 : 0);
      store.transaction.onabort = () => reject(store.transaction.error);
    });
    // Reuse previously installed rows, including user edits. Only the first
    // import needs to download the archive, before the write transaction.
    let install: ((layers: Layer[]) => Layer[]) | undefined;
    if (version < 2) {
      const { cleanTraffic, prepareTraffic } = await import("./traffic");
      install = version === 1 ? cleanTraffic : await prepareTraffic();
    }
    return await new Promise<Layer[]>((resolve, reject) => {
      const tx = db.transaction(
        "layers",
        install || write ? "readwrite" : "readonly",
      );
      const table = tx.objectStore("layers");
      let value: Layer[];
      tx.oncomplete = () => resolve(value);
      tx.onabort = () =>
        reject(tx.error ?? Error("Не удалось сохранить данные в браузере"));
      if (write && !install) {
        value = write;
        table.put(write, "current");
        return;
      }
      // A second tab may have installed the data during the fetch.
      const flag = install && table.get(cleaned);
      const read = table.get("current");
      read.onsuccess = () => {
        value = read.result ?? [];
        if (install && !flag?.result) {
          value = install(write ?? value);
          table.put(value, "current");
          table.put(true, imported);
          table.put(true, cleaned);
        } else if (write) {
          value = write;
          table.put(write, "current");
        }
      };
    });
  } finally {
    db.close();
  }
}
