# Signing SETI integration releases

SETI can pin a publisher separately for each integration ID. Signed releases use the existing third-party package format, API compatibility checks, grants, sandbox and update consent. A signature grants no native server privileges. Bundled TypeScript integrations still ship with the host.

## Publish from a trusted checkout

1. Review every file in a clean release directory. Include `integrations` in the manifest's `categories`. Use a new `major.minor.patch` version with no leading zeroes and at most nine digits per component. Omit any previous `seti-signature.json`.
2. Run the helper from the SETI repository root on a separate signing machine with `SETI_INTEGRATION_PUBLISHERS` unset. Supply an Ed25519 PEM private key from protected storage on standard input. Keep it outside the package, host and repository.

```sh
pnpm --dir server exec tsx src/mods/package/sign-integration.ts /absolute/path/to/demo < /secure/demo-ed25519.pem
```

3. Publish the directory including the new `seti-signature.json` without rewriting any files. The helper refuses to overwrite a signature. It prints a suggested public pin for the release. Deliver that pin independently to the host operator.

## Configure the host

Verify the public key through a trusted channel. Merge the entry into the host environment before installing the package through the normal Mods flow.

```sh
export SETI_INTEGRATION_PUBLISHERS='{"demo":{"publicKey":"<base64 Ed25519 SPKI DER>","minimum":"1.0.0"}}'
```

The minimum is the oldest version the host permits, including manual rollbacks. Choose it deliberately. Raising it or changing the key can block an installed release on the next activation. A malformed configuration fails closed during package verification. Removing the pin disables signed releases and removes the ID reservation for future clean installs.

The loader verifies Ed25519 over UTF-8 bytes of `JSON.stringify(['seti-integration-v1', id, version, seti, packageHash(files)])`. The hash covers exactly the validated files before adding the signature. Unreferenced files are neither signed nor installed. The install hash also covers the signature. Live developer reload is disabled for signed packages.

The updater checks retained installed and pending versions to reject downgrades and changed bytes under an existing version. Explicit rollback still requires a retained, previously run, verified version. The configured minimum protects clean installs and versions outside retained history.
