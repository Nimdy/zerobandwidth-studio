"""ltx_trainer.config.LtxTrainerConfig.from_dict, standing in: it keeps the dict and checks what the launcher must set."""


class LtxTrainerConfig:
    def __init__(self, raw):
        self.raw = raw

    @classmethod
    def from_dict(cls, raw, *, mode="train"):
        data = raw["training_strategy"]["data"]
        if data.get("lora_trigger") is not None:
            raise ValueError("the Cockpit never sets a trigger to prepend")
        return cls(raw)
