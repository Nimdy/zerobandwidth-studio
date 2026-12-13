"""Decoder-only adaptation of madebyollin/taehv, MIT; see taehv-LICENSE.txt.
Upstream 011dfc2112197741c540e0bdd5b7b67bcc930771 / taehv.py SHA256
99545f093b36c16297ad182ce18a5dce2ebc98bb611f5e8dfa2dce431ba39ce2.
Only the taeltx2_3 decoder is retained. No checkpoint loader, encoder, CLI,
network code, arbitrary architecture selection, or device selection.
"""
from collections import deque
import torch
from torch import nn
from torch.nn import functional as F


def conv(n_in, n_out, **kwargs):
    return nn.Conv2d(n_in, n_out, 3, padding=1, **kwargs)


class Clamp(nn.Module):
    def forward(self, x):
        return torch.tanh(x / 3) * 3


class MemBlock(nn.Module):
    def __init__(self, n_in, n_out):
        super().__init__()
        self.conv = nn.Sequential(conv(n_in * 2, n_out), nn.ReLU(inplace=True), conv(n_out, n_out), nn.ReLU(inplace=True), conv(n_out, n_out))
        self.skip = nn.Conv2d(n_in, n_out, 1, bias=False) if n_in != n_out else nn.Identity()
        self.act = nn.ReLU(inplace=True)

    def forward(self, x, past):
        return self.act(self.conv(torch.cat([x, past], 1)) + self.skip(x))


class TGrow(nn.Module):
    def __init__(self, n_f, stride):
        super().__init__()
        self.stride = stride
        self.conv = nn.Conv2d(n_f, n_f * stride, 1, bias=False)

    def forward(self, x):
        _, c, h, w = x.shape
        return self.conv(x).reshape(-1, c, h, w)


class TinyLtx23Decoder(nn.Module):
    def __init__(self):
        super().__init__()
        self.decoder = nn.Sequential(
            Clamp(), conv(128, 256), nn.ReLU(inplace=True),
            MemBlock(256, 256), MemBlock(256, 256), MemBlock(256, 256), nn.Upsample(scale_factor=2), TGrow(256, 2), conv(256, 128, bias=False),
            MemBlock(128, 128), MemBlock(128, 128), MemBlock(128, 128), nn.Upsample(scale_factor=2), TGrow(128, 2), conv(128, 64, bias=False),
            MemBlock(64, 64), MemBlock(64, 64), MemBlock(64, 64), nn.Upsample(scale_factor=2), TGrow(64, 2), conv(64, 64, bias=False),
            nn.ReLU(inplace=True), conv(64, 48),
        )

    def load_decoder(self, state):
        expected = self.state_dict()
        if set(state) != set(expected):
            raise ValueError("Decoder tensor names differ from the pinned architecture")
        # Preserve upstream patch_tgrow_layers: keep the last timestep channels
        # if a checkpoint has a larger temporal kernel. Never reshape silently.
        for i, layer in enumerate(self.decoder):
            if isinstance(layer, TGrow):
                key = f"decoder.{i}.conv.weight"
                if state[key].shape[0] > expected[key].shape[0]:
                    state[key] = state[key][-expected[key].shape[0]:]
        if any(state[k].shape != expected[k].shape for k in expected):
            raise ValueError("Decoder tensor shapes differ from the pinned architecture")
        self.load_state_dict(state, strict=True)

    def frames(self, x):
        """Full causal NTCHW sequence; trim seven startup outputs, as upstream.
        Memory persists through every latent cell. Output frames are never
        independently decoded from selected latent cells.
        """
        memory = [None] * len(self.decoder)
        produced = 0
        for latent in x.unbind(1):
            queue = deque([(latent, 0)])
            while queue:
                value, index = queue.popleft()
                if index == len(self.decoder):
                    produced += 1
                    if produced > 7:
                        yield F.pixel_shuffle(value, 4).clamp_(0, 1)
                    continue
                block = self.decoder[index]
                if isinstance(block, MemBlock):
                    following = block(value, value * 0 if memory[index] is None else memory[index])
                    memory[index] = value
                    queue.appendleft((following, index + 1))
                elif isinstance(block, TGrow):
                    grown = block(value)
                    nt, channels, height, width = grown.shape
                    for following in reversed(grown.view(nt // block.stride, block.stride * channels, height, width).chunk(block.stride, 1)):
                        queue.appendleft((following, index + 1))
                else:
                    queue.appendleft((block(value), index + 1))
