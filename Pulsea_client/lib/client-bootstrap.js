import * as utils from "./client-utils.js";
import { resolvePublicTenant, getVenueSlug } from "./tenant-router.js";

Object.assign(window, utils, { resolvePublicTenant, getVenueSlug });

export default utils;
