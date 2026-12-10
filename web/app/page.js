import { redirect } from "next/navigation";
import { CITY_HOME } from "../lib/aevum";
export default function Home() {
  redirect(CITY_HOME);
}
