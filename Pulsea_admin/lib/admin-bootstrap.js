import * as utils from "./admin-utils.js";
import * as tenant from "./admin-tenant.js";

Object.assign(window, utils, tenant);
export { utils, tenant };
export default { ...utils, ...tenant };
