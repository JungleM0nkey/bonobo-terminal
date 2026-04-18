import { type InputHTMLAttributes, forwardRef } from "react";
import classes from "./SettingsInput.module.css";

interface SettingsInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  label?: string;
  error?: string;
  hint?: string;
}

export const SettingsInput = forwardRef<HTMLInputElement, SettingsInputProps>(
  ({ label, error, hint, className, id, style, ...props }, ref) => {
    const inputId = id ?? `settings-input-${label?.toLowerCase().replace(/\s+/g, "-")}`;

    return (
      <div className={classes.wrapper} style={style}>
        {label && (
          <label htmlFor={inputId} className={classes.label}>
            {label}
          </label>
        )}
        <input
          ref={ref}
          id={inputId}
          className={`${classes.input} ${error ? classes.inputError : ""} ${className ?? ""}`}
          {...props}
        />
        {hint && !error && <span className={classes.hint}>{hint}</span>}
        {error && <span className={classes.error}>{error}</span>}
      </div>
    );
  },
);

SettingsInput.displayName = "SettingsInput";
