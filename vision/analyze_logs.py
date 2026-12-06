"""
分析 line_tracker_orient_image.py 存下的記錄檔（pose_log_*.csv），幫你決定三個參數。

用法：
  1) MATCH_THRESHOLD：比較「零件在」與「零件不在」時，兩個範本的最高分
       python analyze_logs.py threshold --present a.csv b.csv --absent c.csv d.csv

  2) POS_TOL_MM / DEPTH_TOL_MM：零件沿單一方向慢慢移動（掃過去），看距離讀數隨偏移量怎麼變
       python analyze_logs.py tolerance --axis x --seated s1.csv s2.csv --unseated u1.csv u2.csv --tol-mm 0.5
       python analyze_logs.py tolerance --axis z --seated ...
     --axis 可以是 x（左右）、y（上下）、z（遠近）；--tol-mm 是你程式裡的 TOLERANCE_MM
     --unseated 可以省略（沒插緊時的資料，用來確認「插緊」與「沒插緊」在偏移時還分得開）

  3) 量測雜訊：零件完全不動時，距離與角度讀數跳多少
       python analyze_logs.py noise --files fixed.csv

只需要 numpy。
"""
import argparse
import csv
import sys

import numpy as np


def load(files):
    rows = []
    for fn in files:
        with open(fn, encoding="utf-8") as f:
            first = None
            for r in csv.DictReader(f):
                try:
                    t = float(r.get("time", "") or 0)
                except ValueError:
                    t = 0.0
                first = t if first is None else first
                r["_file"], r["_t"] = fn, t - first               # 這一列是該檔案開始後第幾秒
                rows.append(r)
    return rows


def col(rows, name, cond=None):
    out = []
    for r in rows:
        if cond is not None and not cond(r):
            continue
        v = r.get(name, "")
        if v not in ("", None):
            out.append(float(v))
    return np.array(out)


def pct(a, q):
    return float(np.percentile(a, q)) if len(a) else float("nan")


# ---------------------------------------------------------------- threshold
def cmd_threshold(args):
    present, absent = load(args.present), load(args.absent)
    if not present or not absent:
        sys.exit("需要 --present 與 --absent 都有資料")
    lo_needed, hi_allowed = 0.0, 1.0
    print(f"零件在：{len(present)} 列；零件不在：{len(absent)} 列\n")
    for name in ("plug_score", "socket_score"):
        pr, ab = col(present, name), col(absent, name)
        label = name.split("_")[0]
        print(f"[{label}]")
        print(f"   零件在  : 最低 {pr.min():.3f}  p1 {pct(pr, 1):.3f}  p5 {pct(pr, 5):.3f}  中位數 {np.median(pr):.3f}")
        print(f"   零件不在: 中位數 {np.median(ab):.3f}  p95 {pct(ab, 95):.3f}  p99 {pct(ab, 99):.3f}  最高 {ab.max():.3f}")
        lo_needed = max(lo_needed, float(ab.max()))
        hi_allowed = min(hi_allowed, pct(pr, 1))
        print("   門檻   漏抓率(零件在、卻低於門檻)   誤抓率(零件不在、卻高於門檻)")
        for th in np.arange(0.40, 0.951, 0.05):
            print(f"   {th:.2f}   {100 * np.mean(pr < th):6.2f}%                     {100 * np.mean(ab >= th):6.2f}%")
        print()
    margin = args.margin
    print(f"兩個範本共用一個門檻：要高於「不在時的最高分」{lo_needed:.3f}，又要低於「在時的 p1」{hi_allowed:.3f}")
    if lo_needed + margin < hi_allowed - margin:
        print(f"==> 建議 MATCH_THRESHOLD ≈ {(lo_needed + hi_allowed) / 2:.2f}"
              f"（可用範圍 {lo_needed + margin:.2f} ～ {hi_allowed - margin:.2f}，兩端各留 {margin} 的餘裕）")
    else:
        print("==> 兩個分布重疊或太接近，單靠門檻分不開：請重畫線，讓範本包含明顯的邊緣（紋理強度要夠），再重新做實驗")


# ---------------------------------------------------------------- tolerance
def sweep(rows, axis, other_limit):
    key = {"x": "dx_mm", "y": "dy_mm", "z": "dz_mm"}[axis]
    others = [k for k in ("dx_mm", "dy_mm", "dz_mm") if k != key]

    def ok(r):
        if r.get("plug_found") != "1" or r.get("socket_found") != "1" or r.get("distance_mm", "") == "" or r.get(key, "") == "":
            return False
        if r.get("absent") == "1":
            return False
        for o in others:                     # 其他軸要接近 0，才能把距離的變化歸因到這一軸
            if r.get(o, "") != "" and abs(float(r[o])) > other_limit:
                return False
        return True
    xs, ds = [], []
    for r in rows:
        if ok(r):
            xs.append(float(r[key]))
            ds.append(float(r["distance_mm"]))
    return np.array(xs), np.array(ds)


def cmd_tolerance(args):
    seated = load(args.seated)
    xs, ds = sweep(seated, args.axis, args.other_limit)
    if len(xs) < 30:
        sys.exit(f"可用的資料太少（{len(xs)} 列）：要兩個範本都抓到、其他軸偏移在 ±{args.other_limit} mm 內")
    unit = "mm"
    print(f"軸 {args.axis}，插緊的資料 {len(xs)} 列，偏移範圍 {xs.min():+.0f} ～ {xs.max():+.0f} {unit}")
    base_sel = np.abs(xs) <= args.bin / 2
    if base_sel.sum() < 10:
        sys.exit("偏移接近 0 的資料太少，無法決定基準距離：請讓掃描通過註冊的位置，或在註冊位置多停留一下")
    base = float(np.median(ds[base_sel]))
    print(f"基準距離（偏移接近 0 的中位數）：{base:.2f} mm；TOLERANCE_MM = {args.tol_mm}\n")

    un_xs = un_ds = None
    if args.unseated:
        un_xs, un_ds = sweep(load(args.unseated), args.axis, args.other_limit)

    edges = np.arange(np.floor(xs.min() / args.bin) * args.bin, xs.max() + args.bin, args.bin)
    print("   偏移區間        列數  距離讀數(平均±標準差)   誤差(讀數−基準)   插緊判成OK" + ("   沒插緊判成NG   兩者差" if un_xs is not None else ""))
    table = []
    for lo in edges:
        hi = lo + args.bin
        sel = (xs >= lo) & (xs < hi)
        if sel.sum() < 5:
            continue
        m, sd = float(ds[sel].mean()), float(ds[sel].std())
        err = m - base
        ok_rate = float(np.mean(ds[sel] - base <= args.tol_mm))
        line = f"   {lo:+5.0f}～{hi:+5.0f}  {sel.sum():5d}   {m:8.2f} ± {sd:4.2f}         {err:+6.2f}          {100 * ok_rate:5.1f}%"
        ng_rate = None
        if un_xs is not None:
            usel = (un_xs >= lo) & (un_xs < hi)
            if usel.sum() >= 5:
                ng_rate = float(np.mean(un_ds[usel] - base > args.tol_mm))
                line += f"        {100 * ng_rate:5.1f}%       {float(un_ds[usel].mean()) - m:+5.2f}"
            else:
                line += "        -             -"
        print(line)
        table.append(((lo + hi) / 2, err, ok_rate, ng_rate, int(sel.sum())))

    # 拐點：從 0 往兩側走，誤差第一次超過 --err-limit（或判定率低於 --rate-min）的位置
    def knee(sign):
        pts = sorted([t for t in table if sign * t[0] >= 0], key=lambda t: sign * t[0])
        last_ok = 0.0
        for c, err, ok_rate, ng_rate, n in pts:
            bad = abs(err) > args.err_limit or ok_rate < args.rate_min or (ng_rate is not None and ng_rate < args.rate_min)
            if bad:
                return last_ok
            last_ok = abs(c) + args.bin / 2
        return last_ok
    kp, kn = knee(+1), knee(-1)
    print(f"\n誤差 ≤ {args.err_limit} mm、判定正確率 ≥ {100 * args.rate_min:.0f}% 的範圍：+{kp:.0f} mm 與 −{kn:.0f} mm 以內")
    limit = min(kp, kn)
    if limit <= 0:
        print("==> 連最靠近 0 的區間都不符合：請先確認 TOLERANCE_MM 與量測雜訊（用 noise 指令）")
    else:
        print(f"==> 這一軸的容許值建議 ≈ {max(1, round(limit * args.safety)):.0f} mm（拐點 {limit:.0f} mm 的 {int(100 * args.safety)}%，留餘裕）")
        print("    另一個下限：使用者照提示實際能擺到多準（請另外做「擺放精度」實驗）。容許值若小於使用者能做到的精度，會一直提示。")


# ---------------------------------------------------------------- noise
def cmd_noise(args):
    rows = load(args.files)
    both = [r for r in rows if r.get("plug_found") == "1" and r.get("socket_found") == "1"]
    print(f"{len(rows)} 列，其中兩個範本都抓到 {len(both)} 列\n")
    # (欄位, 名稱, 離群值的最小門檻：偏離中位數超過 max(5 倍穩健標準差, 這個值) 才算離群)
    metrics = [("distance_mm", "距離讀數 (mm)", 0.05), ("raw_angle", "角度 (度)", 3.0), ("dx_mm", "dx (mm)", 0.5),
               ("dy_mm", "dy (mm)", 0.5), ("dz_mm", "dz (mm)", 1.0)]
    for name, label, floor in metrics:
        src = rows if name == "raw_angle" else both
        if name == "raw_angle":
            # 程式只採用品質 q ≥ 0.4 的角度量測，其餘直接丟掉；所以這裡也照這個規則看
            kept = [r for r in src if r.get("quality", "") != "" and float(r["quality"]) >= args.min_quality and r.get(name, "") != ""]
            rejected = [r for r in src if r.get(name, "") != "" and not (r.get("quality", "") != "" and float(r["quality"]) >= args.min_quality)]
            src = kept
        v = np.array([float(r[name]) for r in src if r.get(name, "") != ""])
        if not len(v):
            continue
        med = float(np.median(v))
        rstd = float(1.4826 * np.median(np.abs(v - med)))             # 穩健標準差：不受少數離群值影響
        thr = max(5 * rstd, floor)
        vals = np.array([float(r[name]) for r in src if r.get(name, "") != ""])
        out = np.abs(vals - med) > thr
        print(f"{label}  (n={len(v)})" + (f"   ← 只計品質 ≥ {args.min_quality} 的列（程式實際採用的）" if name == "raw_angle" else ""))
        print(f"   平均 {v.mean():9.3f}   標準差 {v.std():7.3f}   | 中位數 {med:9.3f}   穩健標準差 {rstd:7.3f}")
        print(f"   最小 {v.min():9.3f}   最大   {v.max():7.3f}   | p5～p95 {pct(v, 5):.3f} ～ {pct(v, 95):.3f}")
        if out.any():
            print(f"   離群值（偏離中位數超過 {thr:.2f}）：{int(out.sum())} 列（{100 * out.mean():.1f}%），去掉之後標準差 {v[~out].std():.3f}")
        else:
            print(f"   沒有離群值（偏離中位數超過 {thr:.2f} 的）")
        if name == "raw_angle":
            rej_vals = np.array([float(r[name]) for r in rejected])
            far = int(np.sum(np.abs(rej_vals - med) > thr)) if len(rej_vals) else 0
            print(f"   被品質門檻丟掉的列：{len(rejected)} 列，其中偏離中位數超過 {thr:.2f} 的有 {far} 列（這些不會影響提示）")
            if out.any():
                print("   仍留下來的離群值（前 12 列）：檔案 / 第幾秒 / 角度 / 品質 / dz")
                shown = 0
                for r, o in zip([r for r in src if r.get(name, "") != ""], out):
                    if o and shown < 12:
                        print(f"      {r['_file']}  {r['_t']:6.1f}s  {float(r[name]):8.2f}  q={float(r['quality']):.2f}  dz={r.get('dz_mm', '')}")
                        shown += 1
        print()
    print("怎麼看：")
    print("  - 標準差遠大於穩健標準差，代表是少數離群值把標準差拉大（要查那幾列發生了什麼，例如零件被拿起、框到別的面）")
    print("  - 距離讀數的標準差，是 TOLERANCE_MM 可以訂多小的下限（容許值小於 2～3 倍標準差，就會一直誤判）")
    print("  - dx、dy、dz 的標準差，是 POS_TOL_MM、DEPTH_TOL_MM 可以訂多小的下限；")
    print("    數值小於 0.1 時，記錄檔本身只存到 0.1 mm，會被四捨五入成 0，不代表真的完全沒有雜訊")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    t = sub.add_parser("threshold")
    t.add_argument("--present", nargs="+", required=True)
    t.add_argument("--absent", nargs="+", required=True)
    t.add_argument("--margin", type=float, default=0.03)
    t.set_defaults(fn=cmd_threshold)
    o = sub.add_parser("tolerance")
    o.add_argument("--axis", choices=["x", "y", "z"], required=True)
    o.add_argument("--seated", nargs="+", required=True)
    o.add_argument("--unseated", nargs="+")
    o.add_argument("--tol-mm", type=float, default=0.5, help="程式裡的 TOLERANCE_MM")
    o.add_argument("--bin", type=float, default=5.0, help="偏移區間寬度 (mm)")
    o.add_argument("--err-limit", type=float, default=None, help="可接受的距離讀數誤差 (mm)；預設是 TOLERANCE_MM 的一半")
    o.add_argument("--rate-min", type=float, default=0.98, help="插緊判成 OK、沒插緊判成 NG 的正確率下限")
    o.add_argument("--other-limit", type=float, default=5.0, help="其他軸的偏移要在這個範圍內才採用 (mm)")
    o.add_argument("--safety", type=float, default=0.7, help="容許值 = 拐點 × 這個比例")
    o.set_defaults(fn=cmd_tolerance)
    n = sub.add_parser("noise")
    n.add_argument("--files", nargs="+", required=True)
    n.add_argument("--min-quality", type=float, default=0.4, help="角度量測的品質門檻（程式裡的 MIN_QUALITY）")
    n.set_defaults(fn=cmd_noise)
    args = ap.parse_args()
    if args.cmd == "tolerance" and args.err_limit is None:
        args.err_limit = args.tol_mm / 2.0
    args.fn(args)


if __name__ == "__main__":
    main()