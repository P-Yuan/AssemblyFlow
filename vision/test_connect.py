import pyrealsense2 as rs

ctx = rs.context()
devices = ctx.query_devices()

if len(devices) == 0:
    print("❌ 沒有偵測到任何 RealSense 裝置，請確認攝影機已插上 USB")
else:
    for dev in devices:
        print(f"✅ 偵測到裝置: {dev.get_info(rs.camera_info.name)}")