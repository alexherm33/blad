"""Makes the files of the natural voices out of Kyutai's own Pocket TTS, for ONNX Runtime.

    pip install pocket-tts==4.0.2 onnx onnxruntime
    python build/voices.py <folder> dutch:nl:daan english:en:alba

Per language: xx-talk.onnx (from pieces of words to frames of sound), xx-sound.onnx (from those frames to samples),
xx-tokenizer.json and xx-voice.safetensors (both as Kyutai made them).
"""

import json
import shutil
import sys
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import torch
from onnxruntime.quantization import QuantType, quantize_dynamic
from pocket_tts import TTSModel
from pocket_tts.modules import attention
from pocket_tts.modules.stateful_module import init_states
from pocket_tts.utils.utils import download_if_necessary, get_predefined_voice
from torch import nn


class Memory:
    """What attention remembers, as a table that grows, instead of one of a fixed size that is written in."""

    def __init__(self, old):
        self.num_heads, self.dim_per_head = old.num_heads, old.dim_per_head

    def init_state(self, batch_size, sequence_length, device, dtype):
        return dict(cache=torch.zeros(2, batch_size, 0, self.num_heads, self.dim_per_head, dtype=dtype))

    def increment_step(self, state, increment):
        pass

    def rope_offset(self, state, batch_size, device):
        return state["place"][0]

    def append_and_get(self, k, v, state):
        cache = torch.cat([state["cache"], torch.stack([k, v])], dim=2)
        state["cache"] = cache
        length = cache.shape[2]
        places = torch.arange(length, dtype=torch.long) + state["place"] + k.shape[1] - length
        return cache[0].permute(0, 2, 1, 3), cache[1].permute(0, 2, 1, 3), places.view(1, -1), state["place"]


class Stateful(nn.Module):
    """A model whose memory goes in and comes out."""

    def __init__(self, model, part):
        super().__init__()
        self.model, self.part = model, part
        for module in part.modules():
            if isinstance(module, attention.StreamingMultiheadAttention):
                module._cache_backend = Memory(module._cache_backend)
        # "first" is only for a kind of padding that isn't used here.
        self.start = {(name, key): value for name, state in init_states(part, 1, 0).items() for key, value in state.items() if key != "first" and (value.numel() or key == "cache")}

    def used(self, prefix):
        self.start = {key: value for key, value in self.start.items() if key[0].startswith(prefix)}
        return self

    def states(self, place, values):
        states = {name: {} for name, module in self.part.named_modules()}
        for name, state in init_states(self.part, 1, 0).items():
            states[name] = {**state, "place": place}
        for (name, key), value in zip(self.start, values, strict=True):
            states[name][key] = value.clone()
        return states


class Talk(Stateful):
    def forward(self, frames, pieces, noise, place, *memory):
        lm = self.part
        states = self.states(place, memory)
        frames = torch.where(torch.isnan(frames), lm.bos_emb, frames)
        inputs = torch.cat([lm.conditioner(pieces), lm.input_linear(frames)], dim=1)
        out = lm.out_norm(lm.transformer(inputs, states))[:, -1]
        zero = torch.zeros_like(noise[:, :1])
        frame = noise + lm.flow_net(out, zero, zero + 1, noise)
        return frame, lm.out_eos(out), *[states[name][key] for name, key in self.start]


class Sound(Stateful):
    def forward(self, frames, place, *memory):
        lm = self.model.flow_lm
        states = self.states(place, memory)
        samples = self.part.decode_from_latent(frames * lm.emb_std + lm.emb_mean, states)
        context = self.part.decoder_transformer.transformer.context
        return samples, *[states[name][key][:, :, -context:] if key == "cache" else states[name][key] for name, key in self.start]


def export(model, inputs, names, outputs, grows, file):
    memory = list(model.start.values())
    olds, news = [f"old_{i}" for i in range(len(memory))], [f"new_{i}" for i in range(len(memory))]
    axes = {**grows}
    for old, new, value in zip(olds, news, memory):
        if value.dim() == 5:
            axes[old], axes[new] = {2: "before"}, {2: "after"}
    # Something to remember, so that the example isn't about an empty table.
    memory = [torch.zeros(2, 1, 7, *value.shape[3:]) if value.dim() == 5 else value for value in memory]
    torch.onnx.export(model, (*inputs, *memory), str(file), input_names=[*names, *olds], output_names=[*outputs, *news], dynamic_axes=axes, opset_version=18, dynamo=False, external_data=False)


def main():
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    for one in sys.argv[2:]:
        language, short, voice = one.split(":")
        model = TTSModel.load_model(language=language)
        model.eval()
        model.float()
        assert model.flow_lm.flow_type == "lsd" and model.flow_lm.z_proj is None
        with torch.no_grad():
            talk = Talk(model, model.flow_lm)
            large = folder / f"{short}-large.onnx"
            export(talk, (torch.zeros(1, 1, 32), torch.zeros(1, 3, dtype=torch.long), torch.zeros(1, 32), torch.tensor([7])), ["frames", "pieces", "noise", "place"], ["frame", "done"], {"frames": {1: "frames"}, "pieces": {1: "pieces"}}, large)
            sound = Sound(model, model.mimi).used(("decoder", "upsample"))
            export(sound, (torch.zeros(1, 3, 32), torch.tensor([7])), ["frames", "place"], ["samples"], {"frames": {1: "frames"}, "samples": {2: "samples"}}, folder / f"{short}-sound.onnx")
        # The large tables of the language model in whole numbers: a third of the size, and faster.
        graph = onnx.load(large).graph
        steps = [node.name for node in graph.node if node.op_type == "MatMul" and node.name.split("/")[-2] in ("in_proj", "out_proj", "linear1", "linear2")]
        assert len(steps) == 4 * len(model.flow_lm.transformer.layers)
        quantize_dynamic(large, folder / f"{short}-talk.onnx", nodes_to_quantize=steps, weight_type=QuantType.QInt8)
        print(language, len(steps), "steps in whole numbers")
        check(model, folder, short, large)
        large.unlink()
        # The words and the speaker, exactly as Kyutai made them.
        shutil.copy(download_if_necessary(str(model.config.flow_lm.lookup_table.tokenizer_path)), folder / f"{short}-tokenizer.json")
        assert json.loads((folder / f"{short}-tokenizer.json").read_text("utf8"))["model"]["type"] == "Unigram"
        shutil.copy(download_if_necessary(get_predefined_voice(language, voice)), folder / f"{short}-voice.safetensors")


def check(model, folder, short, large):
    """The same numbers as PyTorch, in one go and in two."""
    ask = lambda file: ort.InferenceSession(str(file), providers=["CPUExecutionProvider"])
    rng = np.random.default_rng(1)
    for kind, file, wrapper in (("talk", large, Talk(model, model.flow_lm)), ("sound", folder / f"{short}-sound.onnx", Sound(model, model.mimi).used(("decoder", "upsample")))):
        session = ask(file)
        memory = [value.numpy() for value in wrapper.start.values()]
        place = 0
        worst = 0
        for length in (5, 1, 12):
            frames = rng.normal(size=(1, length, 32)).astype(np.float32)
            inputs = {"frames": frames, "place": np.array([place])}
            if kind == "talk":
                inputs = {"frames": frames, "pieces": rng.integers(0, 4000, (1, length)), "noise": rng.normal(size=(1, 32)).astype(np.float32), "place": inputs["place"]}
            with torch.no_grad():
                wanted = [value.numpy() for value in wrapper(*map(torch.from_numpy, inputs.values()), *map(torch.from_numpy, memory))]
            got = session.run(None, {**inputs, **{f"old_{i}": value for i, value in enumerate(memory)}})
            worst = max(worst, *(float(np.abs(a - b).max()) for a, b in zip(wanted[:1], got[:1])))
            memory = got[2 if kind == "talk" else 1 :]
            place += 2 * length if kind == "talk" else 16 * length
        print(f"  {kind}: largest difference with PyTorch {worst:.1e}")
        assert worst < 2e-3


main()
