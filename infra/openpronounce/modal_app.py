"""Serve OpenPronounce v0.3.0 on Modal behind Modal's proxy auth.

The image mirrors upstream's CPU `Dockerfile` but installs from
`requirements.lock`, resolved as of the v0.3.0 release. Upstream pins nothing,
so its own Dockerfile resolves against whatever PyPI holds on the day of the
build, and by 2026-12 that no longer resolves at all. Upstream's code is copied
unmodified from a checkout named by OPENPRONOUNCE_SRC. See README.md.
"""

import os
import subprocess
from pathlib import Path

import modal

PORT = 8000
HERE = Path(__file__).parent
SRC = Path(os.environ.get("OPENPRONOUNCE_SRC", HERE / "OpenPronounce"))

image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("ffmpeg", "espeak-ng", "libsndfile1")
    .env({"HF_HOME": "/models", "PYTHONDONTWRITEBYTECODE": "1"})
    .uv_pip_install(
        requirements=[str(HERE / "requirements.lock")],
        extra_index_url="https://download.pytorch.org/whl/cpu",
        extra_options="--index-strategy unsafe-best-match",
    )
    .add_local_dir(
        SRC,
        "/app",
        copy=True,
        ignore=[".git", "assets", "docs", "tests", "*.ipynb", "__pycache__"],
    )
    .run_commands(
        "pip install --no-deps /app",
        # Bake both Wav2Vec2 checkpoints into the image so a cold container
        # starts without downloading 2.4 GB.
        'python -c "from openpronounce.speech import _load_models; _load_models()"',
        'python -c "from openpronounce.phones import _load_model; _load_model()"',
    )
)

app = modal.App("verbatim-openpronounce")


@app.server(
    image=image,
    port=PORT,
    # Two cores and memory for both model checkpoints plus torch.
    cpu=2,
    memory=8192,
    # Inference blocks the async server, so keep one request per container.
    target_concurrency=1,
    # Cap spend at two containers for this one-at-a-time workload.
    max_containers=2,
    # Stop billing after two idle minutes; checkpoints are baked into the image.
    scaledown_window=120,
    startup_timeout=300,
    # OpenPronounce has no auth of its own; Modal's proxy auth gates it.
    unauthenticated=False,
)
class OpenPronounce:
    @modal.enter()
    def start(self) -> None:
        subprocess.Popen(
            ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", str(PORT)],
            cwd="/app",
        )
