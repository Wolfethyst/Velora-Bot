#!/usr/bin/env python3
"""Persistent Vosk STT worker. Loads the model once, then reads WAV file paths
from stdin (one per line) and writes JSON results to stdout.

Protocol:
  Input:  /path/to/file.wav\n
  Output: {"text": "recognized words"}\n
  On error: {"error": "message"}\n

Startup:
  python3 vosk-worker.py [model_dir]
  Prints {"ready": true}\n when the model is loaded and ready.
"""

import json
import os
import sys
import wave


def main() -> None:
    model_dir = sys.argv[1] if len(sys.argv) > 1 else os.environ.get(
        "VOSK_MODEL_DIR",
        os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bin", "vosk-model"),
    )

    if not os.path.isdir(model_dir):
        print(json.dumps({"error": f"Vosk model not found at {model_dir}"}), flush=True)
        sys.exit(1)

    try:
        from vosk import Model, KaldiRecognizer, SetLogLevel  # type: ignore
    except ImportError:
        print(json.dumps({"error": "vosk Python package not installed"}), flush=True)
        sys.exit(1)

    SetLogLevel(-1)
    model = Model(model_dir)

    # Signal readiness
    print(json.dumps({"ready": True}), flush=True)

    # Process requests from stdin
    for line in sys.stdin:
        wav_path = line.strip()
        if not wav_path:
            continue

        try:
            if not os.path.isfile(wav_path):
                print(json.dumps({"error": f"File not found: {wav_path}"}), flush=True)
                continue

            wf = wave.open(wav_path, "rb")
            if wf.getnchannels() != 1 or wf.getsampwidth() != 2 or wf.getcomptype() != "NONE":
                wf.close()
                print(json.dumps({"error": "Audio must be mono WAV 16-bit PCM"}), flush=True)
                continue

            rec = KaldiRecognizer(model, wf.getframerate())

            while True:
                data = wf.readframes(4000)
                if len(data) == 0:
                    break
                rec.AcceptWaveform(data)

            wf.close()
            result = json.loads(rec.FinalResult())
            text = result.get("text", "").strip()
            print(json.dumps({"text": text}), flush=True)

        except Exception as e:
            print(json.dumps({"error": str(e)}), flush=True)


if __name__ == "__main__":
    main()
