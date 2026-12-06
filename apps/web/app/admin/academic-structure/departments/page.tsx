import { redirect } from 'next/navigation';

/** Old per-entity page — now a tab of the single Academic structure screen. */
export default function Redirect() {
  redirect('/admin/academic-structure?tab=departments');
}
