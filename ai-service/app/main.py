from fastapi import FastAPI
from pydantic import BaseModel, Field

app = FastAPI(title="HERVOICE Topic Classifier", version="0.1.0")

LABELS = {
    "emotional_support": ("feel", "alone", "afraid", "support", "stress", "cope"),
    "legal_resources": ("law", "legal", "lawyer", "right", "court", "volunteer"),
    "health_resources": ("health", "medical", "doctor", "clinic", "injury"),
    "safety_resources": ("safe", "danger", "threat", "emergency", "safety"),
    "community": ("community", "group", "together", "share"),
    "resources": ("where", "service", "resource", "help", "organization"),
}

class ClassificationRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)

@app.get("/health")
def health():
    return {"status": "ok"}

@app.post("/classify")
def classify(payload: ClassificationRequest):
    text = payload.text.casefold()
    topics = [label for label, words in LABELS.items() if any(word in text for word in words)]
    return {"topics": topics or ["general"], "method": "demo-keyword-baseline", "disclaimer": "Labels are approximate and are not risk assessments or professional advice."}
