// Active-low SR latch built from two cross-coupled NANDs.
module sr_latch(input s_n, input r_n, output q, output q_n);
  assign q = ~(s_n & q_n);
  assign q_n = ~(r_n & q);
endmodule
