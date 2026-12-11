import { redirect } from "next/navigation";
import { CITY_HOME, LIVE_ONLY } from "../lib/aevum";
export default function Home() {
  redirect(LIVE_ONLY ? "/claim" : CITY_HOME);
}
