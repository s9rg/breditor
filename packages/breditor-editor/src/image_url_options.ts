/** The opt-in "Image from URL" editor option, shared by local and shared editors (docs/IMAGE_URL_INSERTION.md). */
import {checkRichImageUrlPolicy,type RichImageUrlPolicy,type RichImageUrlAssetStore,type RichCheckedImageUrlPolicy,type RichImageUrlPicker} from "@breditor/experimental-rich-content";

/**
 * The host fetch policy plus the asset store that admits and stores the verified bytes (`RichAssetStore`
 * locally, the host's `SharedAssetStore` in a shared room). The document receives the store's asset
 * reference, never the remote URL.
 */
export interface ImageUrlOptions {
 readonly policy:RichImageUrlPolicy;
 readonly store:RichImageUrlAssetStore;
 /** Offer a vendor or host picker in the form. The chosen address requires an explicit Apply. */
 readonly picker?:RichImageUrlPicker;
}
/** Validate the configuration before any host mutation or durable opening. */
export function checkImageUrlOptions(value:unknown):{readonly policy:RichCheckedImageUrlPolicy;readonly store:RichImageUrlAssetStore;readonly picker?:RichImageUrlPicker}|undefined{
 if(value===undefined)return undefined;
 if(value===null||typeof value!=="object")throw new TypeError("imageUrl must be {policy,store}");
 const {policy,store,picker}=value as {policy?:unknown;store?:{ingest?:unknown};picker?:unknown};
 if(!store||typeof store.ingest!=="function")throw new TypeError("imageUrl.store must ingest image Blobs");
 if(picker!==undefined&&typeof picker!=="function")throw new TypeError("imageUrl.picker must be a function");
 return Object.freeze({policy:checkRichImageUrlPolicy(policy),store:store as RichImageUrlAssetStore,...(picker===undefined?{}:{picker:picker as RichImageUrlPicker})});
}
