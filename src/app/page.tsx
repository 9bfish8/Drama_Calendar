import Calendar from "@/components/Calendar";

// 오늘 날짜(KST)를 요청 시점에 계산하도록 매 요청 렌더링
export const dynamic = "force-dynamic";

export default function Page() {
  return <Calendar />;
}
