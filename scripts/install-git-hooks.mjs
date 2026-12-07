#!/usr/bin/env node
// Points git at the repository's .githooks directory. Runs from `npm install` (prepare);
// skipped in CI and outside a git checkout. Opt out with BREDITOR_NO_GIT_HOOKS=1.
import {execFileSync} from "node:child_process";
if(process.env.CI||process.env.BREDITOR_NO_GIT_HOOKS==="1")process.exit(0);
try{execFileSync("git",["rev-parse","--is-inside-work-tree"],{stdio:"ignore"});}catch{process.exit(0);}
execFileSync("git",["config","core.hooksPath",".githooks"]);
console.log("git hooks: core.hooksPath=.githooks (Rust fmt/clippy/test on commits touching Rust)");
