import { useEffect } from "react";
import { X } from "lucide-react";

type DemoModalProps = {
  open: boolean;
  onClose: () => void;
};

/**
 * Demo video modal.
 *
 * Currently plays a temporary placeholder video.
 * To swap in the real TableTap demo, update DEMO_VIDEO_EMBED_URL below —
 * only the URL value needs to change, nothing else in the modal.
 */
const DEMO_VIDEO_EMBED_URL =
  "https://www.youtube.com/embed/vcqu6nUc51E";

const DemoModal = ({ open, onClose }: DemoModalProps) => {
  // Close on Escape key while the modal is open.
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="TableTap Demo Video"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      {/* Backdrop: click outside the modal content to close */}
      <div
        className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Modal content */}
      <div className="relative z-10 w-full max-w-3xl overflow-hidden rounded-3xl bg-white shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close demo video"
          className="absolute right-4 top-4 z-20 rounded-full bg-white/90 p-2 text-slate-500 shadow-sm transition hover:bg-orange-50 hover:text-orange-600"
        >
          <X className="h-5 w-5" />
        </button>

        {/* Video area — replace DEMO_VIDEO_EMBED_URL to swap in the real demo */}
        <div className="flex aspect-video w-full items-center justify-center bg-slate-900">
          <iframe
            className="h-full w-full border-0"
            src={DEMO_VIDEO_EMBED_URL}
            title="TableTap Demo Video"
            allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
      </div>
    </div>
  );
};

export default DemoModal;
