// src/app/login/page.tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation"; // ✨ Next.js 13+ 引入路由跳轉的方法

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  // 登入成功/失敗後顯示的提示訊息；type 決定 toast 顏色
  const [toastMsg, setToastMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const router = useRouter(); // 初始化路由
  const testServerUrl = process.env.NEXT_PUBLIC_API_URL;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);

    try {
      // 呼叫你的平台後端登入 API
      const response = await fetch(`${testServerUrl}/aimaker/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      const data = await response.json();
      if (response.ok && data.xAimakerSession && data.userId) {
        console.log("登入成功，取得的 sessionToken:", data.xAimakerSession);

        // token, userId 存進localStorage
        localStorage.setItem("token", data.xAimakerSession);
        localStorage.setItem("userId", data.userId);
        setToastMsg({ type: "success", text: "登入成功！" });

        setTimeout(() => {
          router.push("/project");
        }, 1000);
      } else {
        setToastMsg({ type: "error", text: `登入失敗: ${data?.message || "帳號或密碼錯誤"}` });
      }
    } catch (error) {
      console.error("登入發生錯誤", error);
      alert("連線後端失敗");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-100 text-gray-800">
      {/* 登入結果提示：自動消失，不需要使用者按確認；成功綠色、失敗紅色 */}
      {toastMsg && (
        <div
          className={`fixed top-4 left-1/2 -translate-x-1/2 text-white text-sm font-medium px-4 py-2 rounded-lg shadow-lg z-50 ${
            toastMsg.type === "success" ? "bg-green-600" : "bg-red-600"
          }`}
        >
          {toastMsg.type === "success" ? "✅" : "⚠️"} {toastMsg.text}
        </div>
      )}

      <div className="bg-white p-8 rounded-xl shadow-md w-full max-w-md border border-gray-200">
        <h2 className="text-2xl font-bold mb-6 text-center text-blue-600">登入 AIMaker</h2>

        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-600 mb-1">AIMaker 帳號 </label>
            <input
              type="email"
              placeholder="請輸入帳號"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full p-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-600 mb-1">密碼</label>
            <div className="flex items-center w-full border border-gray-300 rounded-lg focus-within:ring-2 focus-within:ring-blue-500">
              <input
                type={showPassword ? "text" : "password"}
                placeholder="請輸入密碼"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="flex-1 p-2.5 outline-none text-sm bg-transparent rounded-l-lg"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="px-3 text-gray-400 hover:text-gray-600 shrink-0"
                tabIndex={-1}
              >
                {showPassword ? (
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                  </svg>
                ) : (
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                  </svg>
                )}
              </button>
            </div>
          </div>
          <button
            type="submit"
            disabled={isLoading}
            className="w-full bg-blue-600 text-white font-bold p-2.5 rounded-lg hover:bg-blue-700 transition disabled:bg-blue-300 text-sm shadow-sm"
          >
            {isLoading ? "登入驗證中..." : "確認登入"}
          </button>
        </form>
      </div>
    </div>
  );
}