Vendored parts of [threejs-talking-avatar](https://github.com/majidmanzarpour/threejs-talking-avatar).

Source: `packages/threejs-talking-avatar/demo/src`.
Only the GNM head renderer (`portrait/`), the Three.js renderer setup (`core/`),
the speech morph mapping and the expression helpers are copied here. The
local-agent, TTS and ElevenLabs pipelines are intentionally not part of the
dashboard.

Files are unchanged except for `portrait/GnmHead.ts`: the model URL now points
to `/avatar/gnm-neutral.runtime.glb`, which is served from `dashboard/public`.

License: Apache-2.0 (see `packages/threejs-talking-avatar/LICENSE`). Third-party
terms are listed in `packages/threejs-talking-avatar/THIRD_PARTY_NOTICES.md`.
