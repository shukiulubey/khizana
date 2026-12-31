"""
يجهّز نموذجي ورقة للعمل داخل المتصفح: يصغّرهما من ١٤٣ إلى نحو ٣٥ ميغابايت، ويقسمهما أجزاء ليكمل التنزيل بعد الانقطاع.
يعمل على خوادم GitHub عند نشر الموقع. النماذج لا تُحفظ في المستودع.

    pip install onnx onnxruntime numpy
    python scripts/web_models.py --out app/dist/ocr
"""
import argparse
import hashlib
import json
import shutil
import sys
import tempfile
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto as T
from onnx import helper, numpy_helper
from onnxruntime.quantization import QuantType, quantize_dynamic

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from server.config import ROOT, load_config  # noqa: E402
from server.models import ModelStore  # noqa: E402

PART = 2_000_000


def used_only(m):
    used = {i for n in m.graph.node for i in n.input} | {o.name for o in m.graph.output}
    keep = [t for t in m.graph.initializer if t.name in used]
    del m.graph.initializer[:]
    m.graph.initializer.extend(keep)
    return m


def expand(m):
    """يفك الأوزان المخزنة بنصف الدقة، ويحوّل Gemm إلى ضرب وجمع ليشملهما التصغير."""
    init = {t.name: t for t in m.graph.initializer}
    nodes = []
    for n in m.graph.node:
        if n.op_type == "Cast" and n.input[0] in init and n.attribute[0].i == T.FLOAT:
            m.graph.initializer.append(numpy_helper.from_array(numpy_helper.to_array(init[n.input[0]]).astype(np.float32), n.output[0]))
            init[n.output[0]] = m.graph.initializer[-1]
        elif n.op_type == "Gemm" and n.input[1] in init and len(n.input) == 3:
            a = {x.name: helper.get_attribute_value(x) for x in n.attribute}
            assert a.get("alpha", 1) == 1 and a.get("beta", 1) == 1 and not a.get("transA", 0)
            w = numpy_helper.to_array(init[n.input[1]])
            name = f"{n.input[1]}_mm"
            m.graph.initializer.append(numpy_helper.from_array((w.T if a.get("transB", 0) else w).copy(), name))
            nodes += [helper.make_node("MatMul", [n.input[0], name], [f"{n.output[0]}_mm"]),
                      helper.make_node("Add", [f"{n.output[0]}_mm", n.input[2]], [n.output[0]])]
        else:
            nodes.append(n)
    del m.graph.node[:]
    m.graph.node.extend(nodes)
    return used_only(m)


def halve(m):
    """يخزّن ما بقي من الأوزان العشرية بنصف الدقة، ويفكها المتصفح عند الفتح."""
    casts, big = [], [t for t in m.graph.initializer if t.data_type == T.FLOAT and np.prod(t.dims) > 256]
    for t in big:
        a = numpy_helper.to_array(t)
        if np.abs(a).max() > 60000:
            continue
        name = t.name
        t.CopyFrom(numpy_helper.from_array(a.astype(np.float16), f"{name}_f16"))
        casts.append(helper.make_node("Cast", [f"{name}_f16"], [name], to=T.FLOAT))
    nodes = casts + list(m.graph.node)
    del m.graph.node[:]
    m.graph.node.extend(nodes)
    return m


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, required=True)
    out = ap.parse_args().out
    spec = load_config()["engines"]["waraqa"]
    names = {"reader": "models/turath-h96.onnx", "lines": "book/lines-v6.onnx"}
    store = ModelStore({**spec, "files": [f for f in spec["files"] if f["file"] in names.values()]})
    store.ensure()
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    manifest = {"format": "khizana-web-ocr/1", "files": []}
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        reader = onnx.load(store.dest / names["reader"])
        meta = {p.key: p.value for p in reader.metadata_props}
        manifest |= {"alphabet": json.loads(meta["alphabet"]), "height": int(meta["line_height"]), "maxWidth": int(meta["max_width"])}
        onnx.save(expand(reader), tmp / "f32.onnx")
        quantize_dynamic(tmp / "f32.onnx", tmp / "reader.onnx", op_types_to_quantize=["MatMul"], weight_type=QuantType.QInt8, per_channel=True)
        onnx.save(halve(onnx.load(tmp / "reader.onnx")), tmp / "reader.onnx")
        onnx.save(halve(onnx.load(store.dest / names["lines"])), tmp / "lines.onnx")
        for name in names:
            data = (tmp / f"{name}.onnx").read_bytes()
            parts = []
            for i in range(0, len(data), PART):
                sha = hashlib.sha256(data[i:i + PART]).hexdigest()
                parts.append({"file": f"{sha[:16]}.bin", "sha256": sha, "size": len(data[i:i + PART])})
                (out / parts[-1]["file"]).write_bytes(data[i:i + PART])
            manifest["files"].append({"name": name, "size": len(data), "parts": parts})
    for f in ("ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"):
        shutil.copy(ROOT / "app/node_modules/onnxruntime-web/dist" / f, out / f)
    manifest["size"] = sum(f["size"] for f in manifest["files"]) + 4_000_000  # ومشغّل النماذج مضغوطاً
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
    print(f"حجم التنزيل: {manifest['size'] / 1e6:.1f} ميغابايت")


if __name__ == "__main__":
    main()
