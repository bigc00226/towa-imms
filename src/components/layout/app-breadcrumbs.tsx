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
          return (
            <Fragment key={`${crumb.label}-${index}`}>
              {index > 0 && (
                <BreadcrumbSeparator className={hideOnMobile ? "hidden md:block" : undefined} />
              )}
              <BreadcrumbItem className={hideOnMobile ? "hidden md:inline-flex" : "min-w-0"}>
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
