# dsh-ai-studio

DSH talks to ZeroBandwidth Studio over loopback HTTP. The plugin's name, its `ai_studio_*` tools and its
`AI_STUDIO_*` variables keep the Studio's earlier name; they are its interface and are not renamed.

```
DSH → this plugin → GET/POST /api/agent/* → Guardian → job → receipt → artifact
```

Configuration:

* `AI_STUDIO_URL` — required, must be `http://127.0.0.1:...` (SSH-tunnel a remote Studio)
* `AI_STUDIO_AGENT_TOKEN` — optional; required when Studio has the token set

This plugin does not call Comfy, does not know workflow IDs, and does not switch DGX CODING/STUDIO mode.
