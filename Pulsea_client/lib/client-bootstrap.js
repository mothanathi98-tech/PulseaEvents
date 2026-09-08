import * as utils from "./client-utils.js";
import { resolvedPublicTenant } from "./tenant-router.js";

Object.assign(window, utils, { resolvedPublicTenant });

export default utils;
