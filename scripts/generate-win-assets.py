import math
import os
from PIL import Image, ImageDraw, ImageFont

OUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "build"))
RES_ICONS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "resources", "icons"))
os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(RES_ICONS_DIR, exist_ok=True)


def draw_droplet_icon(size: int = 512) -> Image.Image:
    """绘制 Linear 质感暗色圆角底板 + 柔光渐变水滴图标（4x 超采样抗锯齿 + alpha_composite）"""
    scale = 4
    S = size * scale
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))

    # 1. 外层圆角矩形底板 (#0F1117) 与微弱边框
    base = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    bdraw = ImageDraw.Draw(base)
    pad = int(S * 0.06)
    radius = int(S * 0.22)
    bdraw.rounded_rectangle(
        [pad, pad, S - pad, S - pad],
        radius=radius,
        fill=(15, 17, 23, 255),
        outline=(255, 255, 255, 42),
        width=max(2, int(S * 0.01)),
    )
    img = Image.alpha_composite(img, base)

    # 2. 半透明内层柔光（通过独立图层 alpha_composite 避免覆盖底板不透明度）
    cx, cy = S // 2, int(S * 0.54)
    for r_ratio, alpha in [(0.34, 20), (0.25, 30), (0.17, 40)]:
        glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        gdraw = ImageDraw.Draw(glow)
        r = int(S * r_ratio)
        gdraw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(124, 140, 255, alpha))
        img = Image.alpha_composite(img, glow)

    # 3. 平滑水滴参数曲线 (teardrop curve)
    drop_layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ddraw = ImageDraw.Draw(drop_layer)
    pts = []
    R = S * 0.285
    steps = 160
    for i in range(steps):
        t = (i / steps) * 2 * math.pi
        # t=0 时 y 最小（顶部尖端），t=pi 时 y 最大（底部圆弧）
        sin_half = abs(math.sin(t / 2.0))
        x = cx + R * math.sin(t) * (sin_half ** 0.72) * 0.88
        y = int(S * 0.52) - R * math.cos(t) * 1.02
        pts.append((x, y))

    ddraw.polygon(pts, fill=(124, 140, 255, 255))

    # 水滴内部左下高光弧线
    hl_r = int(S * 0.11)
    hx = cx - int(S * 0.14)
    hy = int(S * 0.53)
    ddraw.arc(
        [hx, hy, hx + hl_r * 2, hy + hl_r * 2],
        start=140,
        end=215,
        fill=(228, 234, 255, 190),
        width=max(2, int(S * 0.016)),
    )

    # 右下星图节点点缀（emerald #34D399）
    dot_r = int(S * 0.044)
    dx, dy = int(S * 0.69), int(S * 0.70)
    ddraw.ellipse(
        [dx - dot_r, dy - dot_r, dx + dot_r, dy + dot_r],
        fill=(52, 211, 153, 255),
        outline=(15, 17, 23, 255),
        width=max(2, int(S * 0.014)),
    )

    img = Image.alpha_composite(img, drop_layer)
    return img.resize((size, size), Image.Resampling.LANCZOS)


def save_ico(base_img: Image.Image, out_path: str):
    sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    base_img.save(out_path, format="ICO", sizes=sizes)


def load_font(size: int):
    for candidate in [
        r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\arial.ttf",
    ]:
        if os.path.exists(candidate):
            try:
                return ImageFont.truetype(candidate, size=size)
            except Exception:
                pass
    return ImageFont.load_default()


def build_sidebar_bmp(icon_img: Image.Image, out_path: str, subtitle: str):
    """NSIS 规范侧栏位图：164 x 314 24位 BMP"""
    W, H = 164, 314
    bg = Image.new("RGB", (W, H), (11, 12, 14))
    draw = ImageDraw.Draw(bg)

    for r in [52, 84, 120]:
        draw.ellipse([82 - r, 96 - r, 82 + r, 96 + r], outline=(28, 32, 46), width=1)

    nodes = [(34, 48), (128, 62), (42, 148), (132, 138)]
    for nx, ny in nodes:
        draw.line([(82, 96), (nx, ny)], fill=(38, 44, 68), width=1)
        draw.ellipse([nx - 2, ny - 2, nx + 2, ny + 2], fill=(124, 140, 255))

    small_icon = icon_img.resize((64, 64), Image.Resampling.LANCZOS)
    bg.paste(small_icon, (50, 64), small_icon)

    font_title = load_font(16)
    font_sub = load_font(11)
    draw.text((38, 168), "Waterproof", fill=(236, 238, 242), font=font_title)
    draw.text((28, 194), subtitle, fill=(132, 138, 155), font=font_sub)

    draw.line([(24, 246), (140, 246)], fill=(28, 31, 40), width=1)
    draw.text((24, 258), "Local Knowledge Base", fill=(98, 104, 120), font=font_sub)
    draw.text((24, 274), "Hybrid RAG + MCP", fill=(52, 211, 153), font=font_sub)

    bg.save(out_path, format="BMP")


def build_header_bmp(icon_img: Image.Image, out_path: str):
    """NSIS 规范顶部横幅位图：150 x 57 24位 BMP（纯白底无缝融合 MUI 原生页眉）"""
    W, H = 150, 57
    bg = Image.new("RGB", (W, H), (255, 255, 255))
    draw = ImageDraw.Draw(bg)

    small = icon_img.resize((40, 40), Image.Resampling.LANCZOS)
    bg.paste(small, (96, 8), small)

    font_title = load_font(12)
    draw.text((16, 20), "Waterproof", fill=(24, 24, 27), font=font_title)
    bg.save(out_path, format="BMP")


if __name__ == "__main__":
    icon_512 = draw_droplet_icon(512)
    icon_512.save(os.path.join(OUT_DIR, "icon.png"), format="PNG")
    save_ico(icon_512, os.path.join(OUT_DIR, "icon.ico"))

    # 同步生成供 Electron 主进程窗口与 Windows 系统托盘加载的真实位图资源
    icon_256 = icon_512.resize((256, 256), Image.Resampling.LANCZOS)
    icon_256.save(os.path.join(RES_ICONS_DIR, "app.png"), format="PNG")
    save_ico(icon_512, os.path.join(RES_ICONS_DIR, "app.ico"))
    tray_32 = icon_512.resize((32, 32), Image.Resampling.LANCZOS)
    tray_32.save(os.path.join(RES_ICONS_DIR, "tray.png"), format="PNG")

    build_sidebar_bmp(icon_512, os.path.join(OUT_DIR, "installerSidebar.bmp"), "Hybrid RAG & MCP")
    build_sidebar_bmp(icon_512, os.path.join(OUT_DIR, "uninstallerSidebar.bmp"), "Uninstall Wizard")
    build_header_bmp(icon_512, os.path.join(OUT_DIR, "installerHeader.bmp"))
    print("Regenerated clean Windows assets in:", OUT_DIR, "and", RES_ICONS_DIR)
