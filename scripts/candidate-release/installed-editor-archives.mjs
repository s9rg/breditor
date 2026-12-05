import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from "node:fs";
import {dirname,resolve} from "node:path";

const workspaces=Object.freeze(["browser","experimental-rich-content","collaboration","editor"]);
export const installedEditorArchivePaths=Object.freeze(workspaces.map(name=>`target/installed-editor-archives/breditor-${name}.tgz`));

export function usesInstalledEditorArchiveEvidence(root){
 return existsSync(resolve(root,"scripts/candidate-release/installed-editor-archives.mjs"));
}

function archiveRecords(installation){
 const {archiveEvidence}=installation;
 assert.deepEqual(archiveEvidence?.map(archive=>archive.name),workspaces.map(name=>`@breditor/${name}`),"Unexpected installed editor archive inventory");
 return archiveEvidence;
}

function verifyArchiveBytes(archive,bytes){
 assert.ok(bytes.length>0&&bytes.length===archive.bytes,`Installed editor archive size differs for ${archive.name}`);
 assert.equal(createHash("sha256").update(bytes).digest("hex"),archive.sha256,`Installed editor archive hash differs for ${archive.name}`);
 assert.equal(`sha512-${createHash("sha512").update(bytes).digest("base64")}`,archive.integrity,`Installed editor archive integrity differs for ${archive.name}`);
}

export function copyInstalledEditorArchives(root,installation){
 const directory=resolve(dirname(realpathSync(installation.consumer)),"archives");
 assert.equal(realpathSync(directory),directory,"Expected the install's own archive directory");
 const records=archiveRecords(installation);
 assert.equal(installation.archives.length,records.length);
 mkdirSync(resolve(root,dirname(installedEditorArchivePaths[0])),{recursive:true});
 for(const [index,archive] of records.entries()){
  assert.match(archive.version,/^[0-9][0-9A-Za-z+.-]*$/u,"Invalid installed editor archive version");
  assert.equal(archive.filename,`breditor-${workspaces[index]}-${archive.version}.tgz`);
  const input=resolve(directory,archive.filename),stat=lstatSync(input);
  assert.ok(stat.isFile()&&stat.size<=32*1024*1024,"Expected a bounded regular npm archive");
  assert.equal(realpathSync(installation.archives[index]),input,"Installed editor archive path differs from the pack result");
  const bytes=readFileSync(input);
  verifyArchiveBytes(archive,bytes);
  writeFileSync(resolve(root,installedEditorArchivePaths[index]),bytes);
 }
}

export function verifyInstalledEditorArchives(installation,readArchive){
 for(const [index,archive] of archiveRecords(installation).entries()){
  verifyArchiveBytes(archive,readArchive(installedEditorArchivePaths[index]));
 }
}
