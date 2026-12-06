// src/app/page.tsx
import { redirect } from "next/navigation"; // ✨ 引入 Next.js 內建的轉址函式

export default function IndexPage() {
  // 呼叫 redirect，Next.js 會直接在伺服器端把瀏覽器帶往 /login
  redirect("/login"); // ✨ 核心動作：直接轉址到組裝規劃區

  // 雖然這行程式碼永遠不會被執行到（因為上面已經轉址了），
  // 但為了符合 TypeScript / React 元件必須回傳 JSX 的規範，我們還是留個 null
  return null;
}