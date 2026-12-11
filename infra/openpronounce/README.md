# OpenPronounce worker

Verbatim's retry scoring calls
[OpenPronounce](https://github.com/Halleck45/OpenPronounce) (MIT, CPU-only) over
HTTP. This directory holds the Modal deployment descriptor,
[`modal_app.py`](modal_app.py), and the dependency lock it installs,
[`requirements.lock`](requirements.lock). The image runs upstream's v0.3.0 code
unmodified.

Upstream's own `Dockerfile` pins no dependencies, so it resolves against
whatever PyPI holds on the day of the build. By December 2026 that set no longer
resolves. The descriptor builds the same image as that `Dockerfile` (Python
3.12, ffmpeg, espeak-ng, CPU torch, both checkpoints baked in) from a lock
resolved as of the v0.3.0 release. The lock's header holds the command that
produced it; rerun it in a checkout of a new tag to upgrade.

## What Convex expects

Convex expects three environment variables. Set them as described in
[docs/scoring.md](../../docs/scoring.md#setup).

| Variable               | Meaning                                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `OPENPRONOUNCE_URL`    | Base URL of the server. Convex posts to `<url>/pronunciation`. Unset turns the feature off: retry takes are not scored and nothing errors. |
| `OPENPRONOUNCE_KEY`    | Sent as the `Modal-Key` header.                                                                                                            |
| `OPENPRONOUNCE_SECRET` | Sent as the `Modal-Secret` header.                                                                                                         |

Convex sends one multipart request per retry take: `file` (a few seconds of
WebM/Opus), `expected_text` and `lang=en`. It never sends a lesson recording.
OpenPronounce loads the whole waveform and runs unchunked inference, so it needs
phrase-length audio.

## Deploy on Modal

```sh
git clone --depth 1 --branch v0.3.0 https://github.com/Halleck45/OpenPronounce.git "$TMPDIR/OpenPronounce"
OPENPRONOUNCE_SRC="$TMPDIR/OpenPronounce" uvx modal deploy modal_app.py
```

The Modal CLI reads `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET`, an API token from
**Settings → API tokens**. The image needs builder version 2025.06 or later; a
new workspace defaults to 2024.10, which the current client refuses. Set it
under **Settings → Image builder version**.

The first deploy takes about five minutes, most of it downloading both Wav2Vec2
checkpoints into the image. Later deploys reuse it.

`modal deploy` prints the URL, which is `OPENPRONOUNCE_URL`. Create a token pair
under **Settings → Proxy tokens**. The token id is `OPENPRONOUNCE_KEY` and the
secret is `OPENPRONOUNCE_SECRET`. A new token is accepted in no environment:
open it under **Manage → Environments** and turn on `main`, or every request
fails with `Webhook token not found`.

OpenPronounce has no authentication of its own. `modal_app.py` sets
`unauthenticated=False`, so Modal's proxy auth rejects a request without a valid
token pair before a container starts.

The server runs blocking inference inside async endpoints, so the descriptor
allows one request per container (`target_concurrency=1`) and at most two
containers (`max_containers=2`). A container stops 120 seconds after its last
request (`scaledown_window=120`), and gets 300 seconds to start
(`startup_timeout=300`).

With no container running, a request does not queue. It starts a container and
gets `503 no upstreams available` while the checkpoints load, about 30 seconds.
The caller retries a 503.
