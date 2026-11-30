#!/usr/bin/env python3
"""Offline speech-to-text using Vosk. Called by the Velora agent as a subprocess.

Usage:
  python3 vosk-transcribe.py <wav_file> [model_dir] [--grammar '<json_array>']

Prints the recognized text to stdout (JSON: {"text": "..."}).
Exits with code 0 on success, 1 on error.

When --grammar is provided (a JSON array of phrases), Vosk constrains
recognition to those phrases plus a small set of filler words, dramatically
improving accuracy for known wake words and custom names.
"""

import json
import os
import sys
import wave

def main() -> None:
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: vosk-transcribe.py <wav_file> [model_dir] [--grammar '<json>']"}), file=sys.stderr)
        sys.exit(1)

    wav_path = sys.argv[1]

    # Parse arguments: positional model_dir and optional --grammar flag
    model_dir = os.environ.get(
        "VOSK_MODEL_DIR",
        os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bin", "vosk-model"),
    )
    grammar_phrases: list[str] | None = None

    i = 2
    while i < len(sys.argv):
        if sys.argv[i] == "--grammar" and i + 1 < len(sys.argv):
            try:
                grammar_phrases = json.loads(sys.argv[i + 1])
            except json.JSONDecodeError:
                print(json.dumps({"error": "Invalid JSON for --grammar"}), file=sys.stderr)
                sys.exit(1)
            i += 2
        else:
            model_dir = sys.argv[i]
            i += 1

    if not os.path.isdir(model_dir):
        print(json.dumps({"error": f"Vosk model not found at {model_dir}"}), file=sys.stderr)
        sys.exit(1)

    if not os.path.isfile(wav_path):
        print(json.dumps({"error": f"Audio file not found: {wav_path}"}), file=sys.stderr)
        sys.exit(1)

    try:
        from vosk import Model, KaldiRecognizer, SetLogLevel  # type: ignore
    except ImportError:
        print(json.dumps({"error": "vosk Python package not installed. Run: pip install vosk"}), file=sys.stderr)
        sys.exit(1)

    SetLogLevel(-1)  # suppress Vosk logs

    model = Model(model_dir)

    wf = wave.open(wav_path, "rb")
    if wf.getnchannels() != 1 or wf.getsampwidth() != 2 or wf.getcomptype() != "NONE":
        print(json.dumps({"error": "Audio must be mono WAV 16-bit PCM"}), file=sys.stderr)
        wf.close()
        sys.exit(1)

    if grammar_phrases is not None:
        # Build vocabulary: split each phrase into individual words,
        # add the full phrases, and include "[unk]" for unknown speech.
        vocab = set()
        for phrase in grammar_phrases:
            vocab.add(phrase.lower().strip())
            for word in phrase.lower().split():
                vocab.add(word.strip())
        vocab.add("[unk]")
        rec = KaldiRecognizer(model, wf.getframerate(), json.dumps(sorted(vocab)))
    else:
        rec = KaldiRecognizer(model, wf.getframerate())

    while True:
        data = wf.readframes(4000)
        if len(data) == 0:
            break
        rec.AcceptWaveform(data)

    wf.close()

    result = json.loads(rec.FinalResult())
    text = result.get("text", "").strip()
    print(json.dumps({"text": text}))


if __name__ == "__main__":
    main()
