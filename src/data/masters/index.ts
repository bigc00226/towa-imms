import type { ISODateTime } from "@/types/common";
import type { Database } from "@/types/database";
import { buildMaterials, buildProducts } from "./items";
import { buildDepartments, buildEmployees } from "./organization";
import { buildCustomers, buildSuppliers } from "./partners";
import { buildLocations, buildPaymentTerms, buildProcesses, buildUnits } from "./settings-masters";

export { COMPANY_PROFILE } from "./company";

export type MasterData = Pick<
  Database,
  "departments" | "employees" | "customers" | "suppliers" | "products" | "materials" | "processes" | "units" | "locations" | "paymentTerms"
>;

/** マスタ一式を作る（at はマスタの登録日時） */
export function buildMasters(at: ISODateTime): MasterData {
  return {
    departments: buildDepartments(at),
    employees: buildEmployees(at),
    customers: buildCustomers(at),
    suppliers: buildSuppliers(at),
    products: buildProducts(at),
    materials: buildMaterials(at),
    processes: buildProcesses(at),
    units: buildUnits(at),
    locations: buildLocations(at),
    paymentTerms: buildPaymentTerms(at),
  };
}
