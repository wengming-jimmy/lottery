#!/usr/bin/env python3
"""產生摸彩程式部署架構圖卡 docs/architecture.png（1800x1125）。"""
import random
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

W, H = 1800, 1125
SERIF = "/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc"
SANS = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
SANSB = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"
GOLD = (212, 175, 55)
CREAM = (243, 231, 195)
LIGHT = (255, 233, 168)
MUTED = (205, 190, 225)

def font(path, size):
    return ImageFont.truetype(path, size)

img = Image.new("RGB", (W, H))
d = ImageDraw.Draw(img, "RGBA")
# 背景漸層（深紫魔法風，與抽獎畫面一致）
for y in range(H):
    t = y / H
    d.line([(0, y), (W, y)], fill=(int(58 - 51 * t), int(26 - 24 * t), int(120 - 94 * t)))
random.seed(42)
for _ in range(220):
    x, y, r = random.uniform(0, W), random.uniform(0, H), random.uniform(0.6, 2.2)
    a = random.randint(50, 200)
    d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 240, 200, a))
d.rounded_rectangle([18, 18, W - 18, H - 18], radius=28, outline=GOLD + (200,), width=3)

def center(text, y, f, fill):
    w = d.textlength(text, font=f)
    d.text(((W - w) / 2, y), text, font=f, fill=fill)

center("摸彩程式・部署架構", 44, font(SERIF, 64), LIGHT)
center("GitHub Pages 前台  ×  Apps Script 後端  ×  Google 試算表資料庫", 128, font(SANS, 30), MUTED)

def box(x, y, w, h, title, lines, title_color=LIGHT):
    d.rounded_rectangle([x, y, x + w, y + h], radius=22,
                        fill=(20, 8, 50, 205), outline=GOLD + (220,), width=3)
    d.rounded_rectangle([x, y, x + w, y + 74], radius=22, fill=(212, 175, 55, 70))
    d.rectangle([x, y + 52, x + w, y + 74], fill=(212, 175, 55, 70))
    tw = d.textlength(title, font=font(SERIF, 36))
    d.text((x + (w - tw) / 2, y + 16), title, font=font(SERIF, 36), fill=title_color)
    ty = y + 96
    for line in lines:
        if line.startswith("• "):
            d.text((x + 28, ty), "•", font=font(SANSB, 27), fill=GOLD)
            d.text((x + 56, ty), line[2:], font=font(SANS, 27), fill=CREAM)
        elif line == "":
            ty += 14
            continue
        else:
            d.text((x + 28, ty), line, font=font(SANSB, 27), fill=LIGHT)
        ty += 44

def arrow(x1, x2, y, label):
    d.line([(x1, y), (x2 - 16, y)], fill=GOLD, width=5)
    d.polygon([(x2 - 16, y - 12), (x2, y), (x2 - 16, y + 12)], fill=GOLD)
    tw = d.textlength(label, font=font(SANS, 23))
    cx = (x1 + x2) / 2
    d.rounded_rectangle([cx - tw / 2 - 10, y - 48, cx + tw / 2 + 10, y - 10],
                        radius=10, fill=(26, 10, 64, 255), outline=GOLD + (160,), width=2)
    d.text((cx - tw / 2, y - 42), label, font=font(SANS, 23), fill=LIGHT)

Y, BH, BW = 215, 520, 385
xs = [55, 495, 935, 1375]
box(xs[0], Y, BW, BH, "使用者", [
    "主持人／管理員",
    "• 後台設定名單、獎項（密碼門）",
    "• 現場大螢幕抽獎",
    "• 不在場作廢重抽",
    "",
    "參加者",
    "• 手機查中獎名單",
    "• 輸入號碼或姓名",
])
box(xs[1], Y, BW, BH, "前台 GitHub Pages", [
    "index.html",
    "• 抽獎＋後台＋中獎名單",
    "winners.html",
    "• 中獎查詢・30 秒更新",
    "config.js",
    "• 後端 API 網址",
    "localStorage",
    "• 離線備份・斷網可抽",
])
box(xs[2], Y, BW, BH, "後端 Apps Script", [
    "「摸彩程式後端」",
    "• 綁定試算表・300a2.office",
    "doGet 免密碼讀取",
    "• 目前活動＋活動清單",
    "doPost 密碼驗證",
    "• check／saveAll",
    "• getEvent／deleteEvent",
    "• LockService 寫入鎖",
])
box(xs[3], Y, BW - 15, BH, "Google 試算表", [
    "「摸彩程式資料庫」",
    "• 設定（活動／密碼）",
    "• 名單・獎項",
    "• 中獎紀錄",
    "　↑ 目前活動鏡像",
    "• 活動庫",
    "　每活動一列整份 JSON",
    "　分段儲存・可切換",
])
for i, label in enumerate(["HTTPS", "JSON", "API"]):
    arrow(xs[i] + BW + 6, xs[i + 1] - 6, Y + 250, label)

# 部署流程帶
by = 768
d.rounded_rectangle([55, by, W - 55, by + 238], radius=22,
                    fill=(20, 8, 50, 205), outline=GOLD + (220,), width=3)
d.text((90, by + 24), "部署與更新", font=font(SERIF, 38), fill=LIGHT)
rows = [
    ("前台", "改 index.html／winners.html → 推 GitHub（wengming-jimmy/lottery）→ GitHub Pages 自動更新"),
    ("後端", "改 apps-script/Code.gs（版控備份）→ 貼回 Apps Script 編輯器 → 部署新版本（網址不變）"),
    ("資料", "後台操作自動整份同步試算表；活動庫留每活動備份，可新增／切換／刪除活動"),
]
ty = by + 88
for tag, text in rows:
    d.rounded_rectangle([90, ty, 190, ty + 40], radius=12, fill=GOLD)
    tw = d.textlength(tag, font=font(SANSB, 26))
    d.text((90 + (100 - tw) / 2, ty + 5), tag, font=font(SANSB, 26), fill=(42, 15, 85))
    d.text((215, ty + 4), text, font=font(SANS, 27), fill=CREAM)
    ty += 52

center("wengming-jimmy.github.io/lottery　・　中獎查詢 /lottery/winners.html　・　測試 node tests/full-test.mjs",
       1042, font(SANS, 25), MUTED)

out = Path(__file__).with_name("architecture.png")
img.save(out)
print(out, img.size)
