'use server';

import { createAuthenticatedAction } from '@/lib/actions/_shared/create-action';
import { db } from '@/lib/db/client';
import { subscriptionRequests, businesses, invoices } from '@/lib/db/schema';
import { and, eq, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { PAID_PLAN_NAMES } from '@/lib/db/domain-values';
import { z } from 'zod';
import { getIstDateParts } from '@/lib/invoices/ist-date';

export const getAdminDashboardStats = createAuthenticatedAction(
  z.object({}),
  async () => {
    const now = new Date();
    const activeSubCondition = and(
      eq(businesses.subscription_status, 'active'),
      inArray(businesses.subscription_plan, [...PAID_PLAN_NAMES]),
      or(isNull(businesses.subscription_ends_at), gt(businesses.subscription_ends_at, now)),
    );

    // 1. Run all aggregate queries in parallel (collapsed from 7 sequential queries to 5 concurrent queries)
    const [
      [businessCountsRow],
      [requestCountsRow],
      [platformInvoicesRow],
      planDistributionResult,
      monthlyRevenueRows,
    ] = await Promise.all([
      db
        .select({
          totalBusinesses: sql<number>`count(*)::int`,
          // BR-01: "active subscriptions" = PAYING businesses now (paid plan, active, not expired)
          activeSubscriptions: sql<number>`count(*) filter (where ${activeSubCondition})::int`,
        })
        .from(businesses),

      db
        .select({
          totalRevenuePaise: sql<number>`coalesce(sum(${subscriptionRequests.amount_paise}) filter (where ${eq(subscriptionRequests.status, 'approved')}), 0)::bigint`,
          pendingRequestsCount: sql<number>`count(*) filter (where ${eq(subscriptionRequests.status, 'pending')})::int`,
        })
        .from(subscriptionRequests),

      db
        .select({ count: sql<number>`count(*)::int` })
        .from(invoices),

      db
        .select({
          plan: businesses.subscription_plan,
          count: sql<number>`count(*)::int`,
        })
        .from(businesses)
        .groupBy(businesses.subscription_plan),

      // Monthly revenue trend for the last 6 calendar months
      db
        .select({
          // BUG-03: months in India time (the database session runs in UTC).
          monthSort: sql<string>`to_char(${subscriptionRequests.created_at} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM')`,
          revenuePaise: sql<number>`coalesce(sum(${subscriptionRequests.amount_paise}), 0)`,
          claimCount: sql<number>`count(*)`,
        })
        .from(subscriptionRequests)
        // BR-01: a manual plan override is saved as a ₹0 'approved' row; it is not a payment claim, so it must not
        // raise the monthly claim count (its ₹0 never changed the revenue).
        .where(and(eq(subscriptionRequests.status, 'approved'), ne(subscriptionRequests.payment_method, 'manual_override')))
        .groupBy(sql`to_char(${subscriptionRequests.created_at} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM')`),
    ]);

    const planMap: Record<string, number> = {
      trial: 0,
      free: 0,
      essentials: 0,
      professional: 0,
    };

    for (const row of planDistributionResult) {
      if (row.plan) {
        planMap[row.plan.toLowerCase()] = Number(row.count || 0);
      }
    }

    const revenueByMonthSort = new Map<string, { revenuePaise: number; claimCount: number }>();
    for (const row of monthlyRevenueRows) {
      revenueByMonthSort.set(row.monthSort, {
        revenuePaise: Number(row.revenuePaise || 0),
        claimCount: Number(row.claimCount || 0),
      });
    }

    const { year: nowYear, month: nowMonth } = getIstDateParts(now);
    const last6Months = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(nowYear, nowMonth - 1 - i, 1));
      const monthLabel = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
      const monthSort = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      const match = revenueByMonthSort.get(monthSort);

      last6Months.push({
        month: `${monthLabel} ${d.getUTCFullYear() % 100}`,
        revenuePaise: match ? match.revenuePaise : 0,
        claimCount: match ? match.claimCount : 0,
      });
    }

    return {
      totalBusinesses: Number(businessCountsRow?.totalBusinesses ?? 0),
      activeSubscriptions: Number(businessCountsRow?.activeSubscriptions ?? 0),
      totalRevenuePaise: Number(requestCountsRow?.totalRevenuePaise ?? 0),
      pendingRequestsCount: Number(requestCountsRow?.pendingRequestsCount ?? 0),
      platformInvoiceCount: Number(platformInvoicesRow?.count ?? 0),
      planDistribution: planMap,
      monthlyRevenue: last6Months,
    };
  },
  'get-admin-dashboard-stats',
  { requirePlatformAdmin: true, rateLimit: false }
);
