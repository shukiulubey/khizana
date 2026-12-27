"""سجل المحركات. لإضافة محرك: اكتب صنفاً يرث OCREngine وأضفه إلى ENGINES."""
from .base import EngineUnavailable, OCREngine, PageText
from .mistral import MistralEngine
from .nuqta import NuqtaEngine
from .waraqa import WaraqaEngine

ENGINES: dict[str, type[OCREngine]] = {e.name: e for e in (WaraqaEngine, NuqtaEngine, MistralEngine)}

__all__ = ["ENGINES", "EngineUnavailable", "OCREngine", "PageText"]
