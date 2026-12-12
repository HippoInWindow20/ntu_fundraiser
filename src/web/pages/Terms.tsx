import type { ReactNode } from "react";
import { PageTitle } from "@/components/States";

/** Shown with the sign-up checkbox; bump it when the terms change. */
export const TERMS_EFFECTIVE_DATE = "2026 年 12 月 12 日";

export function Terms() {
  return (
    <article className="mx-auto max-w-3xl">
      <PageTitle>服務條款</PageTitle>
      <p className="-mt-4 mb-8 text-sm text-muted-foreground">生效日期：{TERMS_EFFECTIVE_DATE}</p>

      <div className="space-y-8 leading-relaxed">
        <p>
          歡迎使用 NTU FUN（以下稱「本平台」）。本平台讓臺大學生以點數支持同學發起的募資活動。註冊或使用本平台，即表示你已閱讀、了解並同意以下條款；若不同意，請勿註冊或使用本平台。
        </p>

        <Section title="一、使用資格與帳號">
          <li>本平台僅供具臺灣大學學籍的學生註冊，每位學生以一個帳號為限。</li>
          <li>註冊時須提供真實的姓名、學號與聯絡電話，並透過「學號@ntu.edu.tw」信箱收取設定密碼的連結，以確認你是該學號的本人。</li>
          <li>請妥善保管你的密碼。透過你的帳號進行的一切操作，均視為你本人的行為。</li>
          <li>不得冒用他人身分、借用或轉讓帳號。</li>
        </Section>

        <Section title="二、點數">
          <li>學校每學期發放點數給符合資格的帳號；你也可以透過統一金流 PAYUNi 以信用卡儲值，1 元兌換 1 點。</li>
          <li>點數僅能用於支持本平台上的募資活動，不得兌換現金、轉讓給其他使用者或移作他用。</li>
          <li>贊助一經送出即完成，無法取消或退回點數。</li>
          <li>儲值付款失敗時不會入帳；若已扣款卻未入帳，請聯絡平台管理員處理。</li>
          <li>刪除帳號後，帳號內剩餘的點數將無法再使用，亦不予退還。</li>
        </Section>

        <Section title="三、發起募資">
          <li>發起人應如實說明募資的目的、計畫內容、里程碑與支持者回饋，不得誇大或隱瞞。</li>
          <li>發起人應依說明使用所獲得的支持，並兌現所承諾的支持者回饋，且遵守學校的相關規定。</li>
          <li>每個募資活動須設定截止時間與至少一個標籤，並至少由一位負責人管理。負責人須為其團隊成員在本平台上的行為負責。</li>
        </Section>

        <Section title="四、禁止的行為">
          <li>發布不實、詐騙、違法、侵害他人權利（包括著作權與隱私）或歧視、騷擾他人的內容。</li>
          <li>以募資活動從事商業廣告、抽獎、金錢借貸或其他與募資目的不符的行為。</li>
          <li>以自動化程式大量操作，或干擾、破壞本平台的正常運作。</li>
          <li>以不正當方式取得點數，例如利用系統漏洞或冒用他人帳號。</li>
        </Section>

        <Section title="五、檢舉與管理">
          <li>任何已登入的使用者都可以檢舉不當的募資活動（自己參與管理的活動除外）。</li>
          <li>平台管理員會審核檢舉，並得在不另行通知的情況下下架違反本條款的募資活動、刪除不當內容，或停權違規的帳號。</li>
        </Section>

        <Section title="六、個人資料與隱私">
          <li>本平台蒐集你註冊時提供的姓名、學號、電話與 Email，以及你的贊助、儲值、留言與檢舉紀錄，用於提供服務、確認身分與處理爭議。</li>
          <li>你的顯示名稱會公開顯示在你的贊助紀錄與留言旁。你所支持的募資活動的團隊成員，可以看到你的顯示名稱、學號、Email 與累計贊助金額，以便兌現支持者回饋。</li>
          <li>若你是募資活動的負責人，你的顯示名稱與 Email 會顯示在該募資活動頁面上，供已登入的使用者聯絡。</li>
          <li>本平台會以 Cookie 記錄瀏覽與搜尋行為，僅用於統計分析與改善服務。</li>
          <li>信用卡資料由統一金流 PAYUNi 處理，本平台不會取得或儲存你的卡號。</li>
          <li>
            你可以隨時在「帳號設定」中刪除帳號。刪除後，你的姓名、電話、Email 與頭像會被清除，顯示名稱改為「已刪除的使用者」；為了帳務正確，既有的贊助與儲值紀錄及學號仍會保留。
          </li>
        </Section>

        <Section title="七、免責聲明">
          <li>募資活動的內容由發起人自行提供，本平台不保證其真實性，也不保證募資活動一定會完成或兌現回饋。</li>
          <li>本平台將盡力維持服務正常運作，但不保證服務不中斷或完全沒有錯誤。</li>
        </Section>

        <Section title="八、條款修改">
          <li>本平台得視需要修改本條款，修改後的條款會公布於本頁並更新生效日期。修改後繼續使用本平台，即視為同意修改後的條款。</li>
        </Section>
      </div>
    </article>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      <ol className="list-decimal space-y-2 pl-6 marker:text-muted-foreground">{children}</ol>
    </section>
  );
}
