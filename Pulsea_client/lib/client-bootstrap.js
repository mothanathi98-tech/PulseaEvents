import * as utils from "./client-utils.js";
import { resolvePublicTenant } from "./tenant-router.js";

Object.assign(window, utils, { resolvePublicTenant });

export default utils;
