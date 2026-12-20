const Address = require("../models/Address");
const User = require("../models/User");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const { sendSuccess } = require("../utils/apiResponse");

const getAddresses = asyncHandler(async (req, res) => {
  const addresses = await Address.find({ user: req.user._id }).sort("-isDefault -createdAt");
  return sendSuccess(res, 200, "Addresses fetched successfully", addresses);
});

const ALLOWED_ADDRESS_FIELDS = [
  "fullName",
  "phone",
  "addressLine1",
  "addressLine2",
  "city",
  "state",
  "postalCode",
  "country",
  "isDefault",
];

const pickAddressFields = (body = {}) => {
  const picked = {};
  for (const field of ALLOWED_ADDRESS_FIELDS) {
    if (body[field] !== undefined) {
      picked[field] = typeof body[field] === "string" ? body[field].trim() : body[field];
    }
  }
  return picked;
};

const createAddress = asyncHandler(async (req, res) => {
  const addressData = pickAddressFields(req.body);
  const address = await Address.create({ ...addressData, user: req.user._id });
  
  // Mark profile as complete if user has phone + now has an address
  const user = await User.findById(req.user._id);
  if (user && user.phone && user.phone.trim()) {
    user.profileComplete = true;
    await user.save({ validateBeforeSave: false });
  }
  
  return sendSuccess(res, 201, "Address added successfully", { 
    address,
    profileComplete: user?.profileComplete || false,
  });
});

const updateAddress = asyncHandler(async (req, res) => {
  const address = await Address.findOne({ _id: req.params.id, user: req.user._id });
  if (!address) throw ApiError.notFound("Address not found");

  const updates = pickAddressFields(req.body);
  Object.keys(updates).forEach((key) => (address[key] = updates[key]));
  await address.save();

  return sendSuccess(res, 200, "Address updated successfully", address);
});

const deleteAddress = asyncHandler(async (req, res) => {
  const address = await Address.findOneAndDelete({ _id: req.params.id, user: req.user._id });
  if (!address) throw ApiError.notFound("Address not found");

  return sendSuccess(res, 200, "Address deleted successfully");
});

module.exports = { getAddresses, createAddress, updateAddress, deleteAddress };
