"""Convert the detectors to ONNX files that run inside the visitor's browser.

    python scripts/export_web.py            # writes ../public/engine/models/*.onnx

Afterwards raise the version and the sizes in lib/detect/engine/runtime.ts, so that browsers fetch the new files.

Each file answers with the same logit as the PyTorch model, plus a heatmap of where that
logit came from. Weights are stored in half precision, which halves the download.
"""
from __future__ import annotations

import shutil
import sys
from pathlib import Path

import numpy as np
import onnx
import torch
import torch.nn as nn
from onnx import TensorProto, helper, numpy_helper

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from detectify.models import FixedPadConv, load_detector  # noqa: E402

OUT = ROOT.parent / "public" / "engine" / "models"


class Exported(nn.Module):
    """Returns the fake logit, a heatmap and, for the specialist, the class shares."""

    def __init__(self, detector):
        super().__init__()
        self.detector, self.net = detector, detector.net

    def forward(self, x):
        features = self.net.forward_features(x)
        logits = self.net.classifier(features.mean((2, 3)))
        weight = self.net.classifier.weight
        if self.detector.name == "specialist":
            logit = torch.logsumexp(logits[:, 1:], 1) - logits[:, 0]
            toward = torch.softmax(logits[:, 1:], 1) @ weight[1:] - weight[:1]
        else:
            logit = logits[:, 1] - logits[:, 0]
            toward = (weight[1:] - weight[:1]).expand(x.shape[0], -1)
        # The head averages over places, so this splits the logit exactly into what each place added.
        heat = torch.relu((features * toward[:, :, None, None]).sum(1))
        return logit, heat, torch.softmax(logits, 1)


def fix_padding(net: nn.Module, size: int):
    """TensorFlow-style padding depends on the input size. The size is fixed here, so write the padding down."""
    sizes, hooks = {}, []
    for name, m in net.named_modules():
        if type(m).__name__ == "Conv2dSame":
            hooks.append(m.register_forward_pre_hook(lambda _m, x, n=name: sizes.__setitem__(n, x[0].shape[-1])))
    with torch.no_grad():
        net(torch.zeros(1, 3, size, size))
    for h in hooks:
        h.remove()
    modules = dict(net.named_modules())
    for name, side in sizes.items():
        conv = modules[name]
        k, s, d = conv.kernel_size[0], conv.stride[0], conv.dilation[0]
        need = max((-(-side // s) - 1) * s + (k - 1) * d + 1 - side, 0)
        conv.__class__, conv.padding, conv.pad = FixedPadConv, (0, 0), (need // 2, need - need // 2)


def halve(path: Path):
    """Store the weights as float16 and widen them again when the file is opened."""
    model = onnx.load(path)
    casts = []
    for w in model.graph.initializer:
        if w.data_type == TensorProto.FLOAT and np.prod(w.dims) > 64:
            name = w.name
            small = numpy_helper.from_array(numpy_helper.to_array(w).astype(np.float16), name + "_half")
            w.CopyFrom(small)
            casts.append(helper.make_node("Cast", [name + "_half"], [name], to=TensorProto.FLOAT))
    nodes = casts + list(model.graph.node)
    del model.graph.node[:]
    model.graph.node.extend(nodes)
    onnx.checker.check_model(model)
    onnx.save(model, path)


def export(name: str) -> Path:
    detector = load_detector(name, ROOT / "weights")
    fix_padding(detector.net, detector.size)
    path = OUT / f"{name}.onnx"
    torch.onnx.export(Exported(detector).eval(), torch.zeros(2, 3, detector.size, detector.size), str(path), opset_version=17, dynamo=False,
                      input_names=["face"], output_names=["logit", "heat", "classes"],
                      dynamic_axes={k: {0: "n"} for k in ("face", "logit", "heat", "classes")})
    halve(path)
    return path


def main():
    import onnxruntime as ort
    OUT.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / "weights" / "yunet_n_dynamic.onnx", OUT / "yunet.onnx")
    for name in sys.argv[1:] or ("specialist", "ffpp"):
        path, detector = export(name), load_detector(name, ROOT / "weights")
        x = torch.randn(3, 3, detector.size, detector.size, generator=torch.Generator().manual_seed(1)) * 0.5
        with torch.inference_mode():
            want = detector(x).numpy()
        got = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"]).run(["logit"], {"face": x.numpy()})[0]
        gap = float(np.abs(got - want).max())
        if gap > 0.05:
            raise SystemExit(f"{name}: the converted model answers differently ({gap:.3f})")
        print(f"{name}: {path.stat().st_size / 1e6:.1f} MB, largest difference {gap:.4f}")


if __name__ == "__main__":
    main()
