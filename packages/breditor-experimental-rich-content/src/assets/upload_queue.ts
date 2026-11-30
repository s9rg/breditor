import {assetInfo, type AssetRecord, type AssetUploader} from "./types.js";
import {readAsset, updateAsset} from "./database.js";

export async function uploadAssetBytes(uploader: AssetUploader, record: AssetRecord, signal: AbortSignal): Promise<string> {
  const receipt = await new Promise<string>((resolve, reject) => {
    const cancellation = () => new DOMException("Asset upload was cancelled", "AbortError");
    const aborted = (): void => reject(cancellation());
    if (signal.aborted) { aborted(); return; }
    signal.addEventListener("abort", aborted, {once: true});
    // Observe late completion/rejection even if cancellation wins, but never publish it.
    Promise.resolve().then(() => {
      if (signal.aborted) throw cancellation();
      return uploader(assetInfo(record), new Blob([record.payload], {type: record.mime}), signal);
    })
      .then(resolve, reject).finally(() => signal.removeEventListener("abort", aborted));
  });
  signal.throwIfAborted();
  if (typeof receipt !== "string" || receipt.length === 0 || receipt.length > 4096) throw Error("Invalid asset upload receipt");
  return receipt;
}

/** Completion changes asset-host state only; no image/node/history publication. */
export async function uploadAsset(db: IDBDatabase, asset: string, uploader: AssetUploader, signal: AbortSignal): Promise<AssetRecord | undefined> {
  const original = await readAsset(db, asset);
  if (!original || original.status !== "pending" || signal.aborted) return original;
  const started = await updateAsset(db, asset, record => record.status === "pending" && record.epoch === original.epoch
    ? {...record, attempts: record.attempts + 1} : undefined);
  if (started.status !== "pending" || started.epoch !== original.epoch) return started;
  try {
    const storageRef = await uploadAssetBytes(uploader, started, signal);
    if (signal.aborted) return undefined;
    return updateAsset(db, asset, record => record.status === "pending" && record.epoch === started.epoch
      ? {...record, status: "uploaded", storageRef, failure: null} : undefined);
  } catch {
    if (signal.aborted) return undefined;
    return updateAsset(db, asset, record => record.status === "pending" && record.epoch === started.epoch
      ? {...record, status: "failed", failure: "upload_failed"} : undefined);
  }
}
