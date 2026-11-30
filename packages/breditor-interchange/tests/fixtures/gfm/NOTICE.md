# GitHub Flavored Markdown spec fixture

`spec.txt` is an unmodified copy of the GitHub Flavored Markdown Spec,
version 0.29-gfm (2019-04-06), from the `test/spec.txt` file of
[github/cmark-gfm](https://github.com/github/cmark-gfm) at tag `0.29.0.gfm.13`:

    https://raw.githubusercontent.com/github/cmark-gfm/0.29.0.gfm.13/test/spec.txt
    sha256 7d8e5814befec287ac116786d81ff14e0adc9b13295b4494649e995408fd871c

It is vendored so the conformance test
(`../../gfm_conformance.test.ts`, see `docs/GFM_CONFORMANCE.md`) never downloads
anything at test time.

## License

Attribution: *GitHub Flavored Markdown Spec* by GitHub, Inc., itself based on
the *CommonMark Spec* by John MacFarlane, from the source above; no changes were
made. It is licensed under the
[Creative Commons Attribution-ShareAlike 4.0 International License](http://creativecommons.org/licenses/by-sa/4.0/)
(CC-BY-SA 4.0), as its front matter states.

Only the files in this directory are under CC-BY-SA 4.0. They are test data,
not part of any published package (`files` in `package.json` ships `dist` only),
and the rest of Breditor stays under its MIT OR Apache-2.0 license.

To update: replace `spec.txt` with a newer `test/spec.txt` from cmark-gfm, update
the version, URL and checksum above and the `spec` field of
`../../gfm_conformance.exclusions.json`, then follow docs/GFM_CONFORMANCE.md.
