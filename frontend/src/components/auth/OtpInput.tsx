import { useRef, type ClipboardEvent, type KeyboardEvent } from "react";

type OtpInputProps = {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  length?: number;
};

// Six separate boxes feel more like a real OTP field than one long input.
// The parent still owns the full code string in a single piece of state.
const OtpInput = ({
  value,
  onChange,
  disabled = false,
  invalid = false,
  length = 6,
}: OtpInputProps) => {
  const boxes = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length }, (_, index) => value[index] ?? "");

  const setDigit = (index: number, rawValue: string) => {
    const digit = rawValue.replace(/\D/g, "").slice(-1);
    const next = [...digits];
    next[index] = digit;
    onChange(next.join(""));

    // Move to the next box automatically when a digit is entered.
    if (digit && index < length - 1) {
      boxes.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (
    index: number,
    event: KeyboardEvent<HTMLInputElement>,
  ) => {
    if (event.key === "Backspace" && !digits[index] && index > 0) {
      boxes.current[index - 1]?.focus();
    }
    if (event.key === "ArrowLeft" && index > 0) {
      boxes.current[index - 1]?.focus();
    }
    if (event.key === "ArrowRight" && index < length - 1) {
      boxes.current[index + 1]?.focus();
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const pasted = event.clipboardData
      .getData("text")
      .replace(/\D/g, "")
      .slice(0, length);

    if (!pasted) return;
    event.preventDefault();
    onChange(pasted);
    boxes.current[Math.min(pasted.length, length - 1)]?.focus();
  };

  const borderClass = invalid
    ? "border-red-300 focus:border-red-400 focus:ring-2 focus:ring-red-100"
    : "border-orange-100 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

  return (
    <div className="flex flex-wrap justify-center gap-2 sm:gap-3" onPaste={handlePaste}>
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(element) => {
            boxes.current[index] = element;
          }}
          type="text"
          inputMode="numeric"
          autoComplete={index === 0 ? "one-time-code" : "off"}
          maxLength={1}
          disabled={disabled}
          value={digit}
          aria-label={`Digit ${index + 1} of ${length}`}
          aria-invalid={invalid}
          onChange={(event) => setDigit(index, event.target.value)}
          onKeyDown={(event) => handleKeyDown(index, event)}
          className={`h-12 w-11 rounded-xl border bg-white text-center text-lg font-extrabold text-slate-900 outline-none transition disabled:cursor-not-allowed disabled:bg-slate-50 sm:h-14 sm:w-12 ${borderClass}`}
        />
      ))}
    </div>
  );
};

export default OtpInput;
