import { Box } from "@mantine/core";
import classes from "./MessageSkeleton.module.css";

export function MessageSkeleton() {
  return (
    <Box className={classes.root}>
      <div className={classes.dot} />
      <div className={classes.dot} />
      <div className={classes.dot} />
    </Box>
  );
}
