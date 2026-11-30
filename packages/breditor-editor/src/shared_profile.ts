import {compileStandardSharedProfileV1,compileStandardStructuralSharedProfileV2,compileStandardLayoutSharedProfileV3,compileStandardRichSharedProfileV4,type SharedProfileConfiguration,type SharedProfileConfigurationV2,type SharedProfileConfigurationV3,type SharedProfileConfigurationV4,type SharedRustProfile,type SharedProfileModule} from "@breditor/collaboration";
import {withRichRubySharedConfigurationV1,withRichFootnoteSharedConfigurationV1} from "@breditor/experimental-rich-content/rendering";
import {runtimeLoader,type RuntimeInput} from "./runtime_loader.js";

const load=runtimeLoader(()=>import("@breditor/collaboration/wasm"));
export function initializeSharedRuntime(input?:RuntimeInput):Promise<SharedProfileModule>{return load(input);}export const standardSharedProfileConfiguration:SharedProfileConfiguration=Object.freeze({format:"breditor/shared-rich-profile",formatVersion:1,schema:Object.freeze({name:"breditor-editor/standard",version:1}),extensions:Object.freeze([])});
export const structuralSharedProfileConfigurationV2:SharedProfileConfigurationV2=Object.freeze({format:"breditor/shared-rich-profile",formatVersion:2,schema:Object.freeze({name:"breditor-editor/standard",version:2}),extensions:Object.freeze([])});
export const layoutSharedProfileConfigurationV3:SharedProfileConfigurationV3=Object.freeze({format:"breditor/shared-rich-profile",formatVersion:3,schema:Object.freeze({name:"breditor-editor/standard",version:3}),extensions:Object.freeze([])});
/** Stock shared V4: schema `breditor-editor/standard@4`, the same frozen fingerprint as local V4. */
export const richSharedProfileConfigurationV4:SharedProfileConfigurationV4=Object.freeze({format:"breditor/shared-rich-profile",formatVersion:4,schema:Object.freeze({name:"breditor-editor/standard",version:4}),extensions:Object.freeze([])});
/** Opt-in ruby (furigana): the stock shared V4 configuration plus the `breditor-ruby/ruby` extension; the same
 * fingerprint as `rubyProfileBootstrapJsonV4` (docs/RUBY_ANNOTATIONS.md). */
export const rubySharedProfileConfigurationV4:SharedProfileConfigurationV4=Object.freeze(withRichRubySharedConfigurationV1(richSharedProfileConfigurationV4));
/** Opt-in footnotes: the stock shared V4 configuration plus the `breditor-footnote/footnote` extension; the same
 * fingerprint as `footnoteProfileBootstrapJsonV4` (docs/FOOTNOTES.md). */
export const footnoteSharedProfileConfigurationV4:SharedProfileConfigurationV4=Object.freeze(withRichFootnoteSharedConfigurationV1(richSharedProfileConfigurationV4));
/** Returns the original compiled native factory. Acquire a writer lease before create/join/restore. */
export async function createSharedProfile(configuration:SharedProfileConfiguration=standardSharedProfileConfiguration,input?:RuntimeInput):Promise<SharedRustProfile>{
 const snapshot=JSON.parse(JSON.stringify(configuration)) as SharedProfileConfiguration;
 return compileStandardSharedProfileV1(await initializeSharedRuntime(input),snapshot);
}
/** Explicit shared structural V2; never selects the language by inspecting a saved document. */
export async function createStructuralSharedProfileV2(configuration:SharedProfileConfigurationV2=structuralSharedProfileConfigurationV2,input?:RuntimeInput):Promise<SharedRustProfile>{
 const snapshot=JSON.parse(JSON.stringify(configuration)) as SharedProfileConfigurationV2;
 return compileStandardStructuralSharedProfileV2(await initializeSharedRuntime(input),snapshot);
}
/** Explicit headless model13/journal14 factory; requires the host's exclusive writer lease. */
export async function createLayoutSharedProfileV3(configuration:SharedProfileConfigurationV3=layoutSharedProfileConfigurationV3,input?:RuntimeInput):Promise<SharedRustProfile>{
 const snapshot=JSON.parse(JSON.stringify(configuration)) as SharedProfileConfigurationV3;
 return compileStandardLayoutSharedProfileV3(await initializeSharedRuntime(input),snapshot);
}
/** Explicit frozen rich V4 factory, causal model14/journal15; requires the host's exclusive writer lease. */
export async function createRichSharedProfileV4(configuration:SharedProfileConfigurationV4=richSharedProfileConfigurationV4,input?:RuntimeInput):Promise<SharedRustProfile>{
 const snapshot=JSON.parse(JSON.stringify(configuration)) as SharedProfileConfigurationV4;
 return compileStandardRichSharedProfileV4(await initializeSharedRuntime(input),snapshot);
}
