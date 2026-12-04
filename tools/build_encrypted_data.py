"""
単語データを暗号化して data.js を作るスクリプト

使い方（web版フォルダで実行）:
    pip install cryptography
    python tools/build_encrypted_data.py "word_quiz_data.db のパス"

・パスワードを2回聞かれるので、同じものを入力してください（画面には表示されません）。
・web版フォルダの data.js が「暗号化されたデータ」で上書きされます。
・word_quiz_data.db や、暗号化していない単語データは、GitHubに上げないでください。
・パスワードを変えたり単語データを直したりしたら、もう一度このスクリプトを実行し、
  sw.js の CACHE_NAME の番号を上げてから GitHub に上げてください。
"""
import base64
import getpass
import json
import os
import re
import sqlite3
import sys

try:
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
except ImportError:
    print("cryptography が入っていません。先に次のコマンドを実行してください:")
    print("    pip install cryptography")
    sys.exit(1)

ITERATIONS = 600_000          # app.js と同じ値にすること
MIN_PASSWORD_LENGTH = 12
POS_RE = r"（(名|動|形|副|前)）(.*?)(?=\s*（(?:名|動|形|副|前)）|$)"


def load_words(db_path):
    """DBから words（例文つき）と senses（品詞ごとの意味）を作る。"""
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    words, senses = [], []
    for r in conn.execute("SELECT * FROM words ORDER BY id"):
        pos_list = [p.strip() for p in (r["part_of_speech"] or "").split("、") if p.strip()]
        meaning = r["meaning"]
        if len(pos_list) <= 1:
            parts = [(pos_list[0] if pos_list else "", meaning.strip())]
        else:
            parts = [(p, t.strip().strip("　").strip()) for p, t in re.findall(POS_RE, meaning)]
            if [p for p, _ in parts] != pos_list:
                raise ValueError(f"No.{r['id']} {r['word']} の意味を品詞ごとに分けられません: {meaning}")
        words.append({
            "id": r["id"], "word": r["word"], "meaning": meaning, "pos": pos_list,
            "verb_type": r["verb_type"], "question_jp": r["question_jp"], "question_eng": r["question_eng"],
        })
        for p, t in parts:
            senses.append({"id": len(senses) + 1, "word_id": r["id"], "word": r["word"], "pos": p, "meaning": t})
    conn.close()
    return {"words": words, "senses": senses}


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    db_path = sys.argv[1]
    if not os.path.isfile(db_path):
        print(f"DBファイルが見つかりません: {db_path}")
        sys.exit(1)

    data = load_words(db_path)
    print(f"単語 {len(data['words'])} 語 / 意味 {len(data['senses'])} 件を読み込みました。")

    while True:
        pw1 = getpass.getpass("パスワード: ")
        if len(pw1) < MIN_PASSWORD_LENGTH:
            print(f"{MIN_PASSWORD_LENGTH}文字以上にしてください（英単語を3〜4個つなげるのがおすすめです）。")
            continue
        pw2 = getpass.getpass("もう一度入力: ")
        if pw1 != pw2:
            print("一致しませんでした。もう一度入力してください。")
            continue
        break

    salt = os.urandom(16)
    iv = os.urandom(12)
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ITERATIONS)
    key = kdf.derive(pw1.encode("utf-8"))
    plaintext = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ct = AESGCM(key).encrypt(iv, plaintext, None)   # 末尾に認証タグがつく（Web Crypto と同じ形式）

    b64 = lambda b: base64.b64encode(b).decode("ascii")
    payload = {"v": 1, "iter": ITERATIONS, "salt": b64(salt), "iv": b64(iv), "ct": b64(ct)}
    out_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data.js")
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("// 暗号化された単語データ（tools/build_encrypted_data.py で作成）\n")
        f.write("const WORD_DATA_ENC = " + json.dumps(payload) + ";\n")
    print(f"暗号化したデータを書き出しました: {out_path}")
    print("sw.js の CACHE_NAME の番号を上げてから、GitHub に上げてください。")


if __name__ == "__main__":
    main()
