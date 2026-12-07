"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, Suspense } from "react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { buildBreadcrumbs } from "@/components/navigation/nav-config";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui-store";

function Crumbs() {
  const pathname = usePathname();
  const detailLabel = useUiStore((s) => s.detailLabel);
  const crumbs = buildBreadcrumbs(pathname, detailLabel);
  if (crumbs.length === 0) return null;

  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap text-[13px]">
        {crumbs.map((crumb, index) => {
          const isLast = index === crumbs.length - 1;
          // スマートフォンでは最後の2つだけ出す
          const hideOnMobile = index < crumbs.length - 2;
          // スマートフォンで先頭に来る項目の前には区切りを出さない
          const hideSeparatorOnMobile = index - 1 < crumbs.length - 2;
          return (
            <Fragment key={`${crumb.label}-${index}`}>
              {index > 0 && (
                <BreadcrumbSeparator className={hideSeparatorOnMobile ? "hidden md:block" : undefined} />
              )}
              {/* 途中の項目は折り返さず、長いときは最後の項目（詳細の名前）を省略する */}
              <BreadcrumbItem className={cn(hideOnMobile && "hidden md:inline-flex", isLast ? "min-w-0" : "shrink-0 whitespace-nowrap")}>
                {isLast || !crumb.href ? (
                  <BreadcrumbPage className={isLast ? "truncate font-medium" : "text-muted-foreground"}>
                    {crumb.label}
                  </BreadcrumbPage>
                ) : (
                  <BreadcrumbLink asChild>
                    <Link href={crumb.href}>{crumb.label}</Link>
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
            </Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

export function AppBreadcrumbs() {
  return (
    <Suspense fallback={<div className="h-5" />}>
      <Crumbs />
    </Suspense>
  );
}
