import classes from "./ChatToast.module.css";

interface ChatToastProps {
  text: string;
  visible: boolean;
}

export function ChatToast({ text, visible }: ChatToastProps) {
  return (
    <div className={classes.toast} data-visible={visible || undefined}>
      {text.replace(/\*\*/g, "")}
    </div>
  );
}
