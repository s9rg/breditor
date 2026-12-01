# Identity test fixtures (test-only keys)

**These private keys are public test data. Never use them to sign real tokens,
and never put their public halves in a production JWKS.** Anyone with this
repository can sign tokens with them.

- `rsa-2048-a.pk8.b64`, `rsa-2048-b.pk8.b64`: 2048-bit RSA private keys,
  PKCS #8 DER, base64 (standard alphabet, one line). They were generated once
  for the relay's identity-adapter tests because `ring` can sign with RSA keys
  but cannot generate them. `rsa-2048-b` doubles as an impostor key published
  under key A's `kid`.
- P-256 (ES256) test keys are generated fresh on every run and are not stored
  here.

Used by `src/server/identity/tests.rs` and `tests/identity_adapters.rs`
(through `include_str!`); nothing outside tests reads this directory. To
replace a key, generate a new 2048-bit RSA key and store its PKCS #8 DER as one
base64 line, for example:

```sh
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -outform DER | base64 | tr -d '\n'
```
