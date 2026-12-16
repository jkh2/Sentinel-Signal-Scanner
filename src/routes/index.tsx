import { createFileRoute } from "@tanstack/react-router";
import { ScannerApp } from "@/components/scanner/ScannerApp";

export const Route = createFileRoute("/")({
  component: ScannerApp,
});
