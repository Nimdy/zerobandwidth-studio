"""cockpit-taps: the Cockpit's ComfyUI node pack for looking inside a take.

ComfyUI loads this at every start (the Spark installs it from the Cockpit tree,
scripts/spark/studio-ensure.sh), but it acts only in a graph that contains one
of its nodes; no production package does. See taps.py for what it hooks and
the guards it keeps.
"""

from .taps import NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS, PACK_SHA256

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "PACK_SHA256"]
