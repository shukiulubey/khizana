import hashlib
import io
import sys
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from server import models
from server.models import ModelStore

A = bytes(range(256)) * 4000
Z = io.BytesIO()
with zipfile.ZipFile(Z, "w") as z:
    z.writestr("in/b.onnx", b"inner")


@pytest.fixture
def web():
    state = {"cut": 0, "ranges": [], "bad": False}

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): ...

        def do_GET(self):
            if self.path == "/dead":
                return self.send_error(503)
            body = {"/a": A, "/z": Z.getvalue()}[self.path]
            if state["bad"]:
                body = b"x" * len(body)
            rng = self.headers.get("Range")
            state["ranges"].append(rng)
            start = int(rng[6:-1]) if rng else 0
            self.send_response(206 if rng else 200)
            self.send_header("Content-Length", str(len(body) - start))
            self.end_headers()
            end = len(body)
            if state["cut"]:
                state["cut"], end = 0, start + 300_000
            self.wfile.write(body[start:end])

    s = ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    state["url"] = f"http://127.0.0.1:{s.server_port}"
    yield state
    s.shutdown()


@pytest.fixture
def store(web, tmp_path, monkeypatch):
    monkeypatch.setenv("HF_HOME", str(tmp_path / "hf"))
    sha = lambda b: hashlib.sha256(b).hexdigest()  # noqa: E731
    return ModelStore({"dir": str(tmp_path / "m"), "files": [
        {"file": "book/a.onnx", "url": web["url"] + "/a", "sha256": sha(A), "size": len(A)},
        {"file": "b.onnx", "url": web["url"] + "/z", "inside": "in/b.onnx", "sha256": sha(b"inner"), "size": 100, "optional": True}]},
        retry_seconds=0.05)


def test_download_resumes_after_cut(web, store):
    web["cut"] = 1
    with pytest.raises(Exception) as e:
        store.ensure()
    assert "انقطع" in models.explain(e.value) and store.reason()
    store.ensure()
    assert (store.dest / "book/a.onnx").read_bytes() == A and (store.dest / "b.onnx").read_bytes() == b"inner"
    assert any(web["ranges"]) and store.reason() is None
    assert not [p for p in store.dest.rglob("*") if p.suffix != ".onnx" and p.is_file()]


def test_corrupt_file_rejected_and_background_retry_heals(web, store):
    web["bad"] = True
    with pytest.raises(RuntimeError):
        store.ensure()
    assert store.missing()
    web["bad"] = False
    store.start()
    store._thread.join(5)
    assert not store.missing(False)


def test_reuses_earlier_download(web, store, tmp_path):
    old = tmp_path / "hf/hub/models--ieasybooks-org--waraqa/snapshots/x/book/a.onnx"
    old.parent.mkdir(parents=True)
    old.write_bytes(A)
    store.ensure()
    assert None not in web["ranges"] or len(web["ranges"]) == 1  # الملف المضغوط وحده نُزّل
    assert old.exists()


def test_mirror_used_and_one_dead_file_does_not_block_others(web, store):
    store.files[0] |= {"url": web["url"] + "/dead"}
    with pytest.raises(Exception):
        store.ensure()
    assert (store.dest / "b.onnx").exists() and store.current == "book/a.onnx"
    store.files[0]["mirrors"] = [web["url"] + "/a"]
    store.ensure()
    assert store.reason() is None


def test_runner_archive_unpacked(web, tmp_path, monkeypatch):
    monkeypatch.setenv("HF_HOME", str(tmp_path / "hf"))
    s = ModelStore({"dir": str(tmp_path / "n"), "files": [
        {"file": "run/b.onnx", "archive": "r.zip", "url": web["url"] + "/z", "size": 1, "sha256": hashlib.sha256(Z.getvalue()).hexdigest()},
        {"file": "other.exe", "platform": "nowhere", "url": "x", "size": 1, "sha256": ""}]})
    s.ensure()
    assert (tmp_path / "n/run/b.onnx").read_bytes() == b"inner" and s.progress() is None
    assert sorted(p.name for p in (tmp_path / "n").iterdir()) == ["run"]
