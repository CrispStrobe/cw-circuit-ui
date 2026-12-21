// Half adder: sum = a ^ b, carry = a & b.
module half_adder(input a, input b, output sum, output carry);
  assign sum = a ^ b;
  assign carry = a & b;
endmodule
