# Windows signing configuration

The Windows build action submits two requests to the SignPath project
`tikz-editor`. Each XML filename matches its artifact configuration slug.

1. [windows-signing.xml](windows-signing.xml) signs the installed application
   before Tauri bundles it.
2. [windows-release-bundles.xml](windows-release-bundles.xml) signs the NSIS
   and MSI installers and the portable executable.

The action reads the version from `tauri.conf.json`, verifies the built app
metadata and passes the same `version` to both requests. Every signed PE file,
including the application inside the MSI, must have `ProductName=TikZ Editor`
and the matching `ProductVersion`. The MSI container uses `subject` and
`author` restrictions.

## Updating SignPath

SignPath stores its own copy of each configuration. When changing a signing
rule, update the matching configuration in SignPath and keep its parameters
in sync with [action.yml](action.yml). Moving these files requires no changes
to the service.

Run **Test SignPath Windows signing** with the test certificate and check that
both requests use the same version and complete successfully. Never publish
artifacts signed with the test certificate. Keep the production
`release-signing` policy restricted to `master` with trusted build verification,
origin verification and manual approval enabled.

## References

- https://docs.signpath.io/artifact-configuration/examples
- https://docs.signpath.io/artifact-configuration/reference#file-metadata-restrictions
- https://docs.signpath.io/trusted-build-systems/github
