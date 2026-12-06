/* The + in the tab bar is a button, not a place: its press opens the
   Create menu (src/tabBar.tsx) and never comes here. The tabs still want
   a screen for it; this is it, and anything that does land on it is
   sent Home. */
import { Redirect } from "expo-router";

export default function Create() {
  return <Redirect href="/" />;
}
