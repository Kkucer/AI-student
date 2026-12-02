import type { Metadata } from "next";
import { Suspense } from "react";
import { MaterialImport } from "@/components/material-import";

export const metadata: Metadata = {
  title: "导入教学材料",
};

export default function CourseImportPage() {
  return <Suspense fallback={<main id="main-content" className="course-content"><h1>导入教学材料</h1></main>}>
    <MaterialImport />
  </Suspense>;
}
