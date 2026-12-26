import NotFoundCanvas from "@/components/NotFound/NotFound";

export default function NotFound() {
  return (
    <main className="relative h-[100dvh] w-full overflow-hidden bg-[#0b0b0c] text-[#f4f4f5]">
      <NotFoundCanvas
        code="404"
        title="Page not found"
        message="This page doesn't exist or has moved."
        homeHref="/"
        homeLabel="Return to Menu"
        theme="dark"
        accent="#3d7dff"
        className="h-full w-full pb-[max(28px,env(safe-area-inset-bottom))]"
      />
    </main>
  );
}

