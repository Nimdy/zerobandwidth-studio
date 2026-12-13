"""ltx_trainer.wandb_logger.WandbRun, as LTX-2 f0f2f860 has it (wandb_logger.py 19-58): the trainer builds one in its
constructor (trainer.py 78, self._wandb) and log() is a no-op when W&B is off. The NAME is the vendor's: a stand-in
that used another (WandbLogger) let a launcher bound to the wrong name pass here and die on the Spark (run c8a213a4)."""


class WandbRun:
    def __init__(self, *args, **kwargs):
        self._run = None

    def log(self, metrics, *, step=None):
        return None
