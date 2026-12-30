import os
from pathlib import Path
from sarvamai import SarvamAI


def load_env_file(path: Path = Path(".env")) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip())


def main() -> None:
    load_env_file()
    api_key = os.environ.get("SARVAM_API_KEY", "").strip()
    if not api_key:
        raise SystemExit(
            "SARVAM_API_KEY is missing. Paste your key into .env and re-run this script."
        )

    client = SarvamAI(api_subscription_key=api_key)
    response = client.chat.completions(
        model="sarvam-105b-conversations",
        messages=[
            {"role": "system", "content": "You are a helpful conversational assistant."},
            {"role": "user", "content": "Say hello in one short sentence."},
        ],
    )
    print(response.choices[0].message.content)


if __name__ == "__main__":
    main()
