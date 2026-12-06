"""line_tracker_orient_image.py 的實驗記錄工具：記下每次姿態評估的數值，事後存成 CSV 分析，
用來決定 MATCH_THRESHOLD、POS_TOL_MM、DEPTH_TOL_MM 等門檻值該設多少。
跟偵測/引導邏輯本身無關，純粹是調參用的實驗記錄，拿掉不影響主功能。
"""
import time
from collections import deque

CSV_HEADER = ("time,plug_found,plug_score,socket_found,socket_score,distance_mm,"
              "dx_mm,dy_mm,dz_mm,x_state,y_state,z_state,absent\n")


class PoseLogger:
    """每呼叫一次 record() 記一列（時間、分數、距離、各軸偏差與狀態...）；
    save() 存成帶時間戳記的 CSV（對應按鍵 'l'）；clear() 清空，開始記錄下一組實驗條件（對應按鍵 'k'）"""

    def __init__(self, maxlen=600):
        self.rows = deque(maxlen=maxlen)

    def record(self, p_pt, p_score, s_pt, s_score, dist, dx, dy, dz, x_state, y_state, z_state, absent):
        f1 = lambda v, n=1: None if v is None else round(float(v), n)
        self.rows.append((round(time.time(), 3), int(p_pt is not None), round(p_score, 3), int(s_pt is not None),
                           round(s_score, 3), f1(dist, 2),
                           f1(dx), f1(dy), f1(dz), x_state, y_state, z_state, int(absent)))

    def save(self, seconds_per_row=None):
        """存成 CSV；seconds_per_row 給的話，訊息裡會順便估一下記錄了大概多少秒"""
        name = time.strftime("pose_log_%Y%m%d_%H%M%S.csv")
        try:
            with open(name, "w", encoding="utf-8") as f:
                f.write(CSV_HEADER)
                for row in self.rows:
                    f.write(",".join("" if v is None else str(v) for v in row) + "\n")
            dur = f"（約 {len(self.rows) * seconds_per_row:.0f} 秒）" if seconds_per_row else ""
            print(f"已存下最近 {len(self.rows)} 列記錄{dur}：{name}")
            return name
        except OSError as e:
            print("存檔失敗:", e)
            return None

    def clear(self):
        self.rows.clear()
        print("已清空記錄：現在開始記錄一個新的實驗條件")
