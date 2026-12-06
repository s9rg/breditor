# Unicode emoji test data

`emoji-test-15.1.txt` is an unmodified copy of
<https://www.unicode.org/Public/emoji/15.1/emoji-test.txt> (header `Version: 15.1`,
`Date: 2023-06-05, 21:39:54 GMT`), SHA-256
`d876ee249aa28eaa76cfa6dfaa702847a8d13b062aa488d465d0395ee8137ed9`.

© 2023 Unicode®, Inc. Distributed under the
[Unicode License v3](https://www.unicode.org/license.txt) and the
[Unicode Terms of Use](https://www.unicode.org/terms_of_use.html).

It is test data only (not part of any published package).
`packages/breditor-editor/tests/emoji_names.test.ts` pins the hash and checks every
`@breditor/editor/emoji-data` entry against it; nothing is downloaded at test time.
To move to a newer Emoji version, replace the file from unicode.org, update the
hash, name and `emojiVersion` together.
